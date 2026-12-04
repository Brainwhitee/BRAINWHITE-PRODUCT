import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "../../tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

// Framework boundary only: cookies, redirect and cache. All DB, auth, RBAC and invite code is real.
const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (cookieJar.has(k) ? { value: cookieJar.get(k)! } : undefined),
    set: (k: string, v: string) => void cookieJar.set(k, v),
    delete: (k: string) => void cookieJar.delete(k),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
// Email provider boundary: capture the outgoing message so the test reads the emailed link the way
// the recipient would. EmailLog is not a source of raw tokens (it may store a redacted body).
const outbox = vi.hoisted(() => [] as { to: string; html: string }[]);
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (msg: { to: string; html: string }) => {
        outbox.push({ to: msg.to, html: msg.html });
        return { data: { id: `test-${outbox.length}` }, error: null };
      },
    };
  },
}));

import { acceptInvite, inviteMember, regenerateInviteLink } from "./actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `icl-${run}-${tag}` } });
  orgIds.push(org.id);
  const mk = async (role: string) =>
    testDb.user.create({
      data: { orgId: org.id, name: `${tag}-${role}`, email: `${tag}-${role}-${run}-${n++}@example.test`, role, emailVerifiedAt: new Date() },
    });
  return { org, mk };
}

async function loginAs(userId: string) {
  const token = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3_600_000) } });
  cookieJar.set("pd_session", token);
}

function fd(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const tokenFrom = (link: string) => decodeURIComponent(new URL(link).pathname.replace("/invite/", ""));

async function accept(token: string, email: string) {
  const err = await acceptInvite(token, undefined, fd({ name: "New Person", password: "correct-horse-1" })).then(
    (r) => r,
    (e: Error) => e,
  );
  return { err, user: await testDb.user.findUnique({ where: { email } }) };
}

beforeEach(() => {
  cookieJar.clear();
  outbox.length = 0;
  process.env.APP_URL = "https://app.example.test";
});

afterEach(async () => {
  delete process.env.RESEND_API_KEY;
  await testDb.session.deleteMany({ where: { user: { orgId: { in: orgIds } } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("invite Copy Link", () => {
  async function invite(manager: { id: string }, email: string) {
    await loginAs(manager.id);
    await inviteMember(undefined, fd({ email, role: "MENTOR" }));
    const inv = await testDb.invitation.findFirstOrThrow({ where: { email } });
    return inv;
  }

  it("a link built from the stored hash (the old UI behaviour) is rejected", async () => {
    const a = await makeOrg("a");
    const inv = await invite(await a.mk("MANAGER"), `old-${run}@example.test`);
    const { err, user } = await accept(inv.tokenHash, inv.email);
    expect(err).toEqual({ error: expect.stringContaining("no longer valid") });
    expect(user).toBeNull();
  });

  it("the link returned by Copy Link can be accepted and creates the user", async () => {
    const a = await makeOrg("a");
    const email = `new-${run}@example.test`;
    const inv = await invite(await a.mk("MANAGER"), email);
    const res = await regenerateInviteLink(inv.id);
    expect(res.link).toMatch(/^https:\/\/app\.example\.test\/invite\//);
    const { err, user } = await accept(tokenFrom(res.link!), email);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("REDIRECT:/dashboard");
    expect(user).toMatchObject({ orgId: a.org.id, role: "MENTOR" });
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("ACCEPTED");
  });

  it("copying rotates the token: the emailed link stops working, the new one works, no raw token is stored", async () => {
    const a = await makeOrg("a");
    const email = `rot-${run}@example.test`;
    process.env.RESEND_API_KEY = "re_test_boundary";
    const inv = await invite(await a.mk("OWNER"), email);
    const emailed = outbox.filter((m) => m.to === email);
    expect(emailed).toHaveLength(1);
    const oldToken = tokenFrom(/https:\/\/app\.example\.test\/invite\/[^\s"'<>]+/.exec(emailed[0].html)![0]);
    expect(sha256(oldToken)).toBe(inv.tokenHash);

    const res = await regenerateInviteLink(inv.id);
    const newToken_ = tokenFrom(res.link!);
    const after = await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after.tokenHash).toBe(sha256(newToken_));
    expect(after.tokenHash).not.toBe(inv.tokenHash);
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    const stale = await accept(oldToken, email);
    expect(stale.err).toEqual({ error: expect.stringContaining("no longer valid") });
    expect(stale.user).toBeNull();
    const fresh = await accept(newToken_, email);
    expect((fresh.err as Error).message).toBe("REDIRECT:/dashboard");
  });

  it("preserves the path assignment fields on the invitation", async () => {
    const a = await makeOrg("a");
    const mgr = await a.mk("MANAGER");
    const path = await testDb.learningPath.create({ data: { orgId: a.org.id, createdBy: mgr.id, title: "P", status: "PUBLISHED" } });
    const startDate = new Date("2030-01-01T00:00:00Z");
    const inv = await testDb.invitation.create({
      data: { orgId: a.org.id, email: `p-${run}@example.test`, role: "CANDIDATE", invitedBy: mgr.id, pathId: path.id, startDate, tokenHash: sha256(newToken()), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    await loginAs(mgr.id);
    const res = await regenerateInviteLink(inv.id);
    expect(res.link).toBeDefined();
    const after = await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after).toMatchObject({ pathId: path.id, status: "PENDING" });
    expect(after.startDate?.getTime()).toBe(startDate.getTime());
  });

  it("requires a session", async () => {
    await expect(regenerateInviteLink("x")).rejects.toThrow("REDIRECT:/login");
  });

  it("denies a mentor (wrong role) and leaves the token unchanged", async () => {
    const a = await makeOrg("a");
    const inv = await invite(await a.mk("MANAGER"), `wr-${run}@example.test`);
    await loginAs((await a.mk("MENTOR")).id);
    await expect(regenerateInviteLink(inv.id)).rejects.toThrow(/REDIRECT:/);
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).tokenHash).toBe(inv.tokenHash);
  });

  it("denies another organisation's manager (IDOR) and leaves the token unchanged", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const inv = await invite(await a.mk("MANAGER"), `x-${run}@example.test`);
    await loginAs((await b.mk("MANAGER")).id);
    const res = await regenerateInviteLink(inv.id);
    expect(res).toEqual({ error: "This invitation is no longer pending." });
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).tokenHash).toBe(inv.tokenHash);
  });

  it("refuses revoked and accepted invitations", async () => {
    const a = await makeOrg("a");
    const mgr = await a.mk("MANAGER");
    await loginAs(mgr.id);
    for (const status of ["REVOKED", "ACCEPTED"]) {
      const inv = await testDb.invitation.create({
        data: { orgId: a.org.id, email: `${status}-${run}@example.test`, role: "MENTOR", invitedBy: mgr.id, status, tokenHash: sha256(newToken()), expiresAt: new Date(Date.now() + 86_400_000) },
      });
      const res = await regenerateInviteLink(inv.id);
      expect(res.link).toBeUndefined();
      expect(res.error).toBeDefined();
      expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).tokenHash).toBe(inv.tokenHash);
    }
  });

  it("rejects an invalid id", async () => {
    const a = await makeOrg("a");
    await loginAs((await a.mk("MANAGER")).id);
    expect((await regenerateInviteLink("")).error).toBeDefined();
  });
});
