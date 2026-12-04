import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "../../tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { markInviteEmailed } from "@/lib/domain/invitations";

// Framework boundary only: cookies, redirect and cache. DB, auth, RBAC, invite and mailer code is real.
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
// Email provider boundary (Resend SDK). `mode` selects what the provider does with the next send:
// accept it, report an API error in the response (how the SDK reports failures), or throw.
const resendBox = vi.hoisted(() => ({
  mode: "ok" as "ok" | "error" | "throw",
  outbox: [] as { to: string; subject: string; html: string }[],
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (msg: { to: string; subject: string; html: string }) => {
        if (resendBox.mode === "throw") throw new Error("network down");
        if (resendBox.mode === "error") return { data: null, error: { name: "validation_error", message: "rejected" } };
        resendBox.outbox.push({ to: msg.to, subject: msg.subject, html: msg.html });
        return { data: { id: `test-${resendBox.outbox.length}` }, error: null };
      },
    };
  },
}));

import { acceptInvite, inviteMember, regenerateInviteLink, verifyEmailAction } from "./actions";
import { assignPath } from "./paths/actions";
import { candidateLandingPath } from "@/lib/domain/github-gate";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `iev-${run}-${tag}-${n++}` } });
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
const emailedInviteToken = (to: string) => {
  const m = resendBox.outbox.find((e) => e.to === to);
  return tokenFrom(/https:\/\/app\.example\.test\/invite\/[^\s"'<>]+/.exec(m!.html)![0]);
};

async function accept(token: string, email: string) {
  cookieJar.clear();
  const err = await acceptInvite(token, undefined, fd({ name: "New Person", password: "correct-horse-1" })).then(
    (r) => r,
    (e: Error) => e,
  );
  return { err, user: await testDb.user.findUnique({ where: { email } }) };
}

async function invite(managerId: string, email: string) {
  await loginAs(managerId);
  await inviteMember(undefined, fd({ email, role: "MENTOR" }));
  return testDb.invitation.findFirstOrThrow({ where: { email } });
}

beforeEach(() => {
  cookieJar.clear();
  resendBox.outbox.length = 0;
  resendBox.mode = "ok";
  process.env.APP_URL = "https://app.example.test";
  process.env.RESEND_API_KEY = "re_test_boundary";
});

afterEach(async () => {
  delete process.env.RESEND_API_KEY;
  await testDb.session.deleteMany({ where: { user: { orgId: { in: orgIds } } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("invite acceptance only verifies email when the link was delivered by email", () => {
  it("emailed invite, accepted from the email: account is verified", async () => {
    const a = await makeOrg("a");
    const email = `mail-${run}@example.test`;
    const inv = await invite((await a.mk("MANAGER")).id, email);
    expect(inv.deliveredByEmail).toBe(true);

    const { err, user } = await accept(emailedInviteToken(email), email);
    expect((err as Error).message).toBe("REDIRECT:/dashboard");
    expect(user?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(resendBox.outbox.filter((m) => m.to === email && /verify/i.test(m.subject))).toHaveLength(0);
  });

  it("Copy link rotated the token: account is not verified and a verification email is sent", async () => {
    const a = await makeOrg("a");
    const email = `copy-${run}@example.test`;
    const inv = await invite((await a.mk("MANAGER")).id, email);
    expect(inv.deliveredByEmail).toBe(true);

    const res = await regenerateInviteLink(inv.id);
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).deliveredByEmail).toBe(false);

    const { err, user } = await accept(tokenFrom(res.link!), email);
    expect((err as Error).message).toBe("REDIRECT:/dashboard");
    expect(user).toMatchObject({ orgId: a.org.id, role: "MENTOR", emailVerifiedAt: null });
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("ACCEPTED");

    // The normal verification flow completes it: the invitee opens the emailed verification link.
    const verifyMail = resendBox.outbox.find((m) => m.to === email && /verify/i.test(m.subject));
    expect(verifyMail).toBeDefined();
    const vtoken = decodeURIComponent(/[?&]token=([^&"'<>\s]+)/.exec(verifyMail!.html)![1]);
    expect(await verifyEmailAction(vtoken)).toEqual({ success: true });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user!.id } })).emailVerifiedAt).toBeInstanceOf(Date);
  });

  it.each([
    ["the provider reports an error", "error"],
    ["the provider call throws", "throw"],
  ] as const)("failed invite email (%s): account is not verified", async (_label, mode) => {
    const a = await makeOrg("a");
    const email = `fail-${mode}-${run}@example.test`;
    resendBox.mode = mode;
    const inv = await invite((await a.mk("MANAGER")).id, email);
    expect(inv.deliveredByEmail).toBe(false);

    // The manager then hands the link over by Copy link; the invitee accepts it.
    resendBox.mode = "ok";
    const res = await regenerateInviteLink(inv.id);
    const { err, user } = await accept(tokenFrom(res.link!), email);
    expect((err as Error).message).toBe("REDIRECT:/dashboard");
    expect(user?.emailVerifiedAt).toBeNull();
  });

  it("email not configured: the invite is not marked delivered and the account is not verified", async () => {
    delete process.env.RESEND_API_KEY;
    const a = await makeOrg("a");
    const email = `nocfg-${run}@example.test`;
    const inv = await invite((await a.mk("OWNER")).id, email);
    expect(inv.deliveredByEmail).toBe(false);
    const res = await regenerateInviteLink(inv.id);
    const { user } = await accept(tokenFrom(res.link!), email);
    expect(user?.emailVerifiedAt).toBeNull();
  });

  it("a rotation between send and mark is never marked delivered", async () => {
    const a = await makeOrg("a");
    const mgr = await a.mk("MANAGER");
    const sentHash = sha256(newToken());
    const inv = await testDb.invitation.create({
      data: { orgId: a.org.id, email: `race-${run}@example.test`, role: "MENTOR", invitedBy: mgr.id, tokenHash: sha256(newToken()), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    await markInviteEmailed(inv.id, sentHash, testDb);
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).deliveredByEmail).toBe(false);
  });

  describe("Assign path to a new email", () => {
    async function assign(mode: "ok" | "error") {
      const a = await makeOrg("p");
      const mgr = await a.mk("MANAGER");
      const path = await testDb.learningPath.create({ data: { orgId: a.org.id, createdBy: mgr.id, title: "P", status: "PUBLISHED" } });
      const email = `assign-${mode}-${run}@example.test`;
      resendBox.mode = mode;
      await loginAs(mgr.id);
      await assignPath(undefined, fd({ pathId: path.id, email, startDate: "2030-01-01" }));
      return { email, inv: await testDb.invitation.findFirstOrThrow({ where: { email } }) };
    }

    it("emailed: marked delivered, accepting verifies", async () => {
      const { email, inv } = await assign("ok");
      expect(inv.deliveredByEmail).toBe(true);
      const { err, user } = await accept(emailedInviteToken(email), email);
      expect((err as Error).message).toBe(`REDIRECT:${candidateLandingPath()}`);
      expect(user?.emailVerifiedAt).toBeInstanceOf(Date);
    });

    it("email failed: not marked delivered", async () => {
      const { inv } = await assign("error");
      expect(inv.deliveredByEmail).toBe(false);
    });
  });
});
