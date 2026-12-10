import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

// next/headers and next/cache are framework boundaries: the cookie jar is simulated, the DB is real.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) as string } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { assignPath } from "./actions";
import { acceptInvite } from "../actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `invm-${run}-${tag}-${n++}` } });
  orgIds.push(org.id);
  const user = (role: string, status = "ACTIVE") =>
    testDb.user.create({ data: { orgId: org.id, name: `${tag}-${role}`, email: `invm-${tag}-${role}-${run}-${n++}@example.test`, role, status } });
  const owner = await user("OWNER");
  const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: owner.id, title: `Path ${tag}`, status: "PUBLISHED" } });
  return { org, user, owner, path };
}

async function loginAs(userId: string) {
  const token = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
  jar.set("pd_session", token);
}

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

// With no email provider configured, assignPath returns the one-time invite link (the email log stores the
// token redacted), so the test reads the token from that link as the manager would hand it over.
function inviteTokenFrom(res: Awaited<ReturnType<typeof assignPath>>) {
  expect(res).toMatchObject({ success: true, emailSent: false });
  const link = res && "inviteLink" in res ? res.inviteLink : undefined;
  return /\/invite\/([A-Za-z0-9_-]+)$/.exec(link ?? "")![1];
}

// acceptInvite ends with redirect(), which Next implements by throwing NEXT_REDIRECT.
async function accept(token: string) {
  jar.clear();
  await expect(acceptInvite(token, undefined, form({ name: "New Joiner", password: "a-long-password" }))).rejects.toThrow(/NEXT_REDIRECT/);
}

const newEmail = () => `invm-joiner-${run}-${n++}@example.test`;

beforeEach(() => {
  jar.clear();
  delete process.env.RESEND_API_KEY;
});
afterEach(async () => {
  const orgs = orgIds.splice(0);
  await testDb.invitation.deleteMany({ where: { orgId: { in: orgs } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs } } });
});

describe("mentor on path invitations", () => {
  it("stores the mentor on the invitation and the new joiner gets that mentor on accept", async () => {
    const a = await makeOrg("a");
    const mentor = await a.user("MENTOR");
    const email = newEmail();
    await loginAs(a.owner.id);
    const token = inviteTokenFrom(await assignPath(undefined, form({ pathId: a.path.id, email, startDate: "2027-01-04", mentorId: mentor.id })));

    const inv = await testDb.invitation.findFirstOrThrow({ where: { email } });
    expect(inv.mentorId).toBe(mentor.id);

    await accept(token);
    const joiner = await testDb.user.findUniqueOrThrow({ where: { email } });
    const asg = await testDb.assignment.findFirstOrThrow({ where: { userId: joiner.id } });
    expect(asg.mentorId).toBe(mentor.id);
    expect(asg.orgId).toBe(a.org.id);
    expect(await testDb.notification.count({ where: { userId: mentor.id, title: "You are mentoring a new joiner" } })).toBe(1);
  });

  it("rejects a mentor from another organisation and creates no invitation", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const foreign = await b.user("MENTOR");
    const email = newEmail();
    await loginAs(a.owner.id);
    expect(await assignPath(undefined, form({ pathId: a.path.id, email, mentorId: foreign.id }))).toEqual({ error: "Choose a mentor from your organisation" });
    expect(await testDb.invitation.count({ where: { email } })).toBe(0);
  });

  it("rejects a candidate as mentor", async () => {
    const a = await makeOrg("a");
    const cand = await a.user("CANDIDATE");
    const email = newEmail();
    await loginAs(a.owner.id);
    expect(await assignPath(undefined, form({ pathId: a.path.id, email, mentorId: cand.id }))).toEqual({ error: "Choose a mentor from your organisation" });
    expect(await testDb.invitation.count({ where: { email } })).toBe(0);
  });

  it("refuses unauthenticated callers and candidates", async () => {
    const a = await makeOrg("a");
    const mentor = await a.user("MENTOR");
    const email = newEmail();
    await expect(assignPath(undefined, form({ pathId: a.path.id, email, mentorId: mentor.id }))).rejects.toThrow(/NEXT_REDIRECT/);
    await loginAs((await a.user("CANDIDATE")).id);
    await expect(assignPath(undefined, form({ pathId: a.path.id, email, mentorId: mentor.id }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await testDb.invitation.count({ where: { email } })).toBe(0);
  });

  it("drops a mentor deactivated between invite and accept", async () => {
    const a = await makeOrg("a");
    const mentor = await a.user("MENTOR");
    const email = newEmail();
    await loginAs(a.owner.id);
    const token = inviteTokenFrom(await assignPath(undefined, form({ pathId: a.path.id, email, mentorId: mentor.id })));
    await testDb.user.update({ where: { id: mentor.id }, data: { status: "DEACTIVATED" } });

    await accept(token);
    const joiner = await testDb.user.findUniqueOrThrow({ where: { email } });
    expect((await testDb.assignment.findFirstOrThrow({ where: { userId: joiner.id } })).mentorId).toBeNull();
    expect(await testDb.notification.count({ where: { userId: mentor.id } })).toBe(0);
  });

  it("drops a mentor that no longer belongs to the invitation's organisation", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const foreign = await b.user("MENTOR");
    const email = newEmail();
    const token = newToken();
    // A row pointing at another org's user can only arise from bad data; accept must not trust it.
    await testDb.invitation.create({
      data: { orgId: a.org.id, email, role: "CANDIDATE", invitedBy: a.owner.id, pathId: a.path.id, mentorId: foreign.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86400_000) },
    });
    await accept(token);
    const joiner = await testDb.user.findUniqueOrThrow({ where: { email } });
    expect((await testDb.assignment.findFirstOrThrow({ where: { userId: joiner.id } })).mentorId).toBeNull();
  });

  it("keeps existing invitations without a mentor working (nullable column)", async () => {
    const a = await makeOrg("a");
    const email = newEmail();
    const token = newToken();
    await testDb.invitation.create({
      data: { orgId: a.org.id, email, role: "CANDIDATE", invitedBy: a.owner.id, pathId: a.path.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86400_000) },
    });
    expect((await testDb.invitation.findFirstOrThrow({ where: { email } })).mentorId).toBeNull();
    await accept(token);
    const joiner = await testDb.user.findUniqueOrThrow({ where: { email } });
    expect((await testDb.assignment.findFirstOrThrow({ where: { userId: joiner.id } })).mentorId).toBeNull();
  });

  it("clears the invitation's mentor when that user is deleted", async () => {
    const a = await makeOrg("a");
    const mentor = await a.user("MENTOR");
    const email = newEmail();
    await loginAs(a.owner.id);
    await assignPath(undefined, form({ pathId: a.path.id, email, mentorId: mentor.id }));
    await testDb.user.delete({ where: { id: mentor.id } });
    expect((await testDb.invitation.findFirstOrThrow({ where: { email } })).mentorId).toBeNull();
  });
});
