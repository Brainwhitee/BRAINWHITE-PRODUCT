import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { testDb } from "../../tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

// Framework boundaries only: the cookie jar and cache revalidation are simulated, the DB is real.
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

// Capture the outgoing body before the real mailer redacts the token in EmailLog (#60).
const outgoing = vi.hoisted(() => ({ bodies: [] as string[] }));
vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return {
    ...actual,
    sendEmail: async (...args: Parameters<typeof actual.sendEmail>) => {
      outgoing.bodies.push(args[3]);
      return actual.sendEmail(...args);
    },
  };
});

import { acceptInvite, resendInvite } from "./actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
const logSpy = () => vi.spyOn(console, "log").mockImplementation(() => undefined);

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `rsi-${run}-${tag}` } });
  orgIds.push(org.id);
  return org;
}

async function makeUser(orgId: string, tag: string, role: string) {
  return testDb.user.create({ data: { orgId, name: tag, email: `${tag}-${run}@example.test`, role } });
}

async function signIn(userId: string) {
  const token = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
  jar.set("pd_session", token);
}

const form = (id: string) => {
  const fd = new FormData();
  fd.set("id", id);
  return fd;
};

async function seedInvite(orgId: string, inviterId: string, extra: { pathId?: string; startDate?: Date } = {}) {
  return testDb.invitation.create({
    data: {
      orgId,
      email: `joiner-${run}@example.test`,
      role: "CANDIDATE",
      invitedBy: inviterId,
      tokenHash: sha256(newToken()),
      expiresAt: new Date(Date.now() + 86400_000),
      pathId: extra.pathId ?? null,
      startDate: extra.startDate ?? null,
    },
  });
}

beforeEach(() => {
  jar.clear();
  outgoing.bodies.length = 0;
  logSpy();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.emailLog.deleteMany({ where: { orgId: { in: orgIds } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("resendInvite", () => {
  it("carries pathId and startDate over to the re-issued invitation and revokes the old one", async () => {
    const org = await makeOrg("keep");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Backend", createdBy: mgr.id, status: "PUBLISHED" } });
    const startDate = new Date("2030-01-15T00:00:00.000Z");
    const old = await seedInvite(org.id, mgr.id, { pathId: path.id, startDate });
    await signIn(mgr.id);

    await resendInvite(form(old.id));

    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("REVOKED");
    const fresh = await testDb.invitation.findMany({ where: { orgId: org.id, status: "PENDING" } });
    expect(fresh).toHaveLength(1);
    expect(fresh[0].pathId).toBe(path.id);
    expect(fresh[0].startDate?.toISOString()).toBe(startDate.toISOString());
    expect(fresh[0].email).toBe(old.email);
  });

  it("still re-issues a plain invite without a path", async () => {
    const org = await makeOrg("plain");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const old = await seedInvite(org.id, mgr.id);
    await signIn(mgr.id);
    await resendInvite(form(old.id));
    const fresh = await testDb.invitation.findMany({ where: { orgId: org.id, status: "PENDING" } });
    expect(fresh).toHaveLength(1);
    expect(fresh[0].pathId).toBeNull();
    expect(fresh[0].startDate).toBeNull();
  });

  it("drops a path that no longer exists instead of re-issuing a broken invite", async () => {
    const org = await makeOrg("gone");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const old = await seedInvite(org.id, mgr.id, { pathId: "deleted-path-id", startDate: new Date("2030-01-15") });
    await signIn(mgr.id);
    await resendInvite(form(old.id));
    const fresh = await testDb.invitation.findMany({ where: { orgId: org.id, status: "PENDING" } });
    expect(fresh[0].pathId).toBeNull();
    expect(fresh[0].startDate).toBeNull();
  });

  it("the re-issued link, once accepted, creates the path assignment", async () => {
    const org = await makeOrg("accept");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Backend", createdBy: mgr.id, status: "PUBLISHED" } });
    const startDate = new Date("2030-02-01T00:00:00.000Z");
    const old = await seedInvite(org.id, mgr.id, { pathId: path.id, startDate });
    await signIn(mgr.id);
    await resendInvite(form(old.id));

    const outgoingBody = outgoing.bodies.find((body) => body.includes("/invite/"));
    const token = outgoingBody ? /\/invite\/([A-Za-z0-9_-]+)/.exec(outgoingBody)?.[1] : undefined;
    expect(token).toBeTruthy();

    const mail = await testDb.emailLog.findFirstOrThrow({ where: { orgId: org.id, to: old.email } });
    expect(mail.body).toContain("/invite/[redacted]");
    expect(mail.body).not.toContain(token as string);

    jar.clear();
    const fd = new FormData();
    fd.set("name", "New Joiner");
    fd.set("password", "correct-horse-battery");
    await expect(acceptInvite(token as string, undefined, fd)).rejects.toThrow(/NEXT_REDIRECT/);

    const user = await testDb.user.findUniqueOrThrow({ where: { email: old.email } });
    const assignment = await testDb.assignment.findFirstOrThrow({ where: { userId: user.id } });
    expect(assignment.pathId).toBe(path.id);
    expect(assignment.startDate.toISOString()).toBe(startDate.toISOString());
  });

  it("does nothing for an accepted invitation", async () => {
    const org = await makeOrg("done");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const old = await seedInvite(org.id, mgr.id);
    await testDb.invitation.update({ where: { id: old.id }, data: { status: "ACCEPTED" } });
    await signIn(mgr.id);
    await resendInvite(form(old.id));
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(1);
  });

  it("redirects unauthenticated callers and changes nothing", async () => {
    const org = await makeOrg("anon");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const old = await seedInvite(org.id, mgr.id);
    await expect(resendInvite(form(old.id))).rejects.toThrow(/NEXT_REDIRECT/);
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("PENDING");
  });

  it("denies a candidate (wrong role)", async () => {
    const org = await makeOrg("role");
    const mgr = await makeUser(org.id, "mgr", "MANAGER");
    const cand = await makeUser(org.id, "cand", "CANDIDATE");
    const old = await seedInvite(org.id, mgr.id);
    await signIn(cand.id);
    await expect(resendInvite(form(old.id))).rejects.toThrow(/NEXT_REDIRECT/);
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("PENDING");
  });

  it("cannot resend another organisation's invitation", async () => {
    const orgA = await makeOrg("a");
    const orgB = await makeOrg("b");
    const mgrA = await makeUser(orgA.id, "mgra", "MANAGER");
    const mgrB = await makeUser(orgB.id, "mgrb", "MANAGER");
    const foreign = await seedInvite(orgB.id, mgrB.id);
    await signIn(mgrA.id);
    await resendInvite(form(foreign.id));
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe("PENDING");
    expect(await testDb.invitation.count({ where: { orgId: { in: [orgA.id, orgB.id] } } })).toBe(1);
  });
});
