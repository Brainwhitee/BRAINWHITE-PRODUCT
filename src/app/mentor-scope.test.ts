import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "../../tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

// Framework boundary only: cookies, redirect and cache. All DB, auth, RBAC and domain code is real.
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

import { acceptInvite } from "./actions";
import { setBlocked } from "./tasks/actions";
import { markComplete } from "./learn/actions";
import { assignPath } from "./paths/actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `msc-${run}-${tag}` } });
  orgIds.push(org.id);
  const mk = (role: string) =>
    testDb.user.create({
      data: { orgId: org.id, name: `${tag}-${role}`, email: `${tag}-${role}-${run}-${n++}@example.test`.toLowerCase(), role, emailVerifiedAt: new Date() },
    });
  const owner = await mk("OWNER");
  const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: owner.id, title: `Path ${tag}`, status: "PUBLISHED" } });
  return { org, mk, owner, path };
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

const notificationsFor = (userId: string) => testDb.notification.findMany({ where: { userId } });

beforeEach(() => {
  cookieJar.clear();
  process.env.APP_URL = "https://app.example.test";
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.session.deleteMany({ where: { user: { orgId: { in: orgIds } } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

// An assignment whose mentorId is a user of another organisation, as legacy data could contain.
async function legacyAssignment(a: Awaited<ReturnType<typeof makeOrg>>, candidateId: string, mentorId: string) {
  return testDb.assignment.create({ data: { orgId: a.org.id, userId: candidateId, pathId: a.path.id, pathVersion: 1, startDate: new Date(), mentorId } });
}

describe("setBlocked notifies only an in-organisation mentor", () => {
  async function setup(mentorOrg: "same" | "foreign") {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const candidate = await a.mk("CANDIDATE");
    const mentor = mentorOrg === "same" ? await a.mk("MENTOR") : await b.mk("MENTOR");
    const assignment = await legacyAssignment(a, candidate.id, mentor.id);
    const task = await testDb.task.create({ data: { orgId: a.org.id, pathId: a.path.id, title: "Fix the thing" } });
    const ta = await testDb.taskAssignment.create({ data: { assignmentId: assignment.id, taskId: task.id, dueAt: new Date(Date.now() + 86_400_000) } });
    return { candidate, mentor, ta };
  }

  it("notifies a mentor of the same organisation", async () => {
    const { candidate, mentor, ta } = await setup("same");
    await loginAs(candidate.id);
    await setBlocked(undefined, fd({ id: ta.id, reason: "stuck on auth" }));
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("BLOCKED");
    expect(await notificationsFor(mentor.id)).toEqual([expect.objectContaining({ title: "Help requested" })]);
  });

  it("does not notify a mentor id from another organisation", async () => {
    const { candidate, mentor, ta } = await setup("foreign");
    await loginAs(candidate.id);
    await setBlocked(undefined, fd({ id: ta.id, reason: "stuck on auth" }));
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("BLOCKED");
    expect(await notificationsFor(mentor.id)).toEqual([]);
  });

  it("requires a session", async () => {
    await expect(setBlocked(undefined, fd({ id: "x" }))).rejects.toThrow("REDIRECT:/login");
  });

  it("does not let another organisation's user block the task", async () => {
    const { ta } = await setup("same");
    const b = await makeOrg("c");
    await loginAs((await b.mk("CANDIDATE")).id);
    await setBlocked(undefined, fd({ id: ta.id, reason: "x" }));
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("NOT_STARTED");
  });
});

describe("markComplete notifies only an in-organisation mentor", () => {
  async function setup(mentorOrg: "same" | "foreign") {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const section = await testDb.pathSection.create({ data: { pathId: a.path.id, title: "S" } });
    const item = await testDb.pathItem.create({ data: { sectionId: section.id, type: "CONTENT", title: "I", mandatory: true } });
    const candidate = await a.mk("CANDIDATE");
    const mentor = mentorOrg === "same" ? await a.mk("MENTOR") : await b.mk("MENTOR");
    const assignment = await legacyAssignment(a, candidate.id, mentor.id);
    return { candidate, mentor, assignment, item };
  }

  it("notifies a same-organisation mentor when the path completes", async () => {
    const { candidate, mentor, assignment, item } = await setup("same");
    await loginAs(candidate.id);
    await expect(markComplete(fd({ assignmentId: assignment.id, itemId: item.id }))).rejects.toThrow(/REDIRECT:/);
    expect((await testDb.assignment.findUniqueOrThrow({ where: { id: assignment.id } })).status).toBe("COMPLETED");
    expect(await notificationsFor(mentor.id)).toEqual([expect.objectContaining({ title: "Learning path completed" })]);
  });

  it("completes the path but notifies nobody for a foreign mentor id", async () => {
    const { candidate, mentor, assignment, item } = await setup("foreign");
    await loginAs(candidate.id);
    await expect(markComplete(fd({ assignmentId: assignment.id, itemId: item.id }))).rejects.toThrow(/REDIRECT:/);
    expect((await testDb.assignment.findUniqueOrThrow({ where: { id: assignment.id } })).status).toBe("COMPLETED");
    expect(await notificationsFor(mentor.id)).toEqual([]);
  });
});

describe("acceptInvite is all-or-nothing", () => {
  const accept = (token: string) =>
    acceptInvite(token, undefined, fd({ name: "New Person", password: "correct-horse-1" })).then(
      (r) => r,
      (e: Error) => e,
    );

  async function invite(a: Awaited<ReturnType<typeof makeOrg>>, pathId: string | null, email: string) {
    const token = newToken();
    const inv = await testDb.invitation.create({
      data: { orgId: a.org.id, email, role: "CANDIDATE", invitedBy: a.owner.id, pathId, startDate: new Date(), tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    return { token, inv };
  }

  it("creates user, accepts the invitation and assigns the path", async () => {
    vi.stubEnv("GITHUB_CLIENT_ID", "test-client-id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "test-client-secret");
    const a = await makeOrg("a");
    const email = `ok-${run}@example.test`;
    const { token, inv } = await invite(a, a.path.id, email);
    const res = await accept(token);
    expect((res as Error).message).toBe("REDIRECT:/connect-github");
    const user = await testDb.user.findUniqueOrThrow({ where: { email } });
    expect(user.orgId).toBe(a.org.id);
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("ACCEPTED");
    expect(await testDb.assignment.count({ where: { userId: user.id, pathId: a.path.id } })).toBe(1);
  });

  it("returns a user-safe error and keeps nothing when the assignment fails", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const email = `half-${run}@example.test`;
    // Path from another organisation: createAssignment throws "Path not found in this organisation".
    const { token, inv } = await invite(a, b.path.id, email);
    const res = await accept(token);
    expect(res).toEqual({ error: expect.stringContaining("could not finish creating your account") });
    expect(JSON.stringify(res)).not.toMatch(/Path not found|organisation/);
    expect(await testDb.user.findUnique({ where: { email } })).toBeNull();
    expect((await testDb.invitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PENDING");
    expect(cookieJar.has("pd_session")).toBe(false);
  });

  it("rejects an unknown token and an already used invitation", async () => {
    const a = await makeOrg("a");
    expect(await accept(newToken())).toEqual({ error: expect.stringContaining("no longer valid") });
    const { token, inv } = await invite(a, null, `used-${run}@example.test`);
    await testDb.invitation.update({ where: { id: inv.id }, data: { status: "ACCEPTED" } });
    expect(await accept(token)).toEqual({ error: expect.stringContaining("no longer valid") });
  });

  it("validates name and password", async () => {
    const a = await makeOrg("a");
    const { token } = await invite(a, null, `val-${run}@example.test`);
    expect(await acceptInvite(token, undefined, fd({ name: "x", password: "correct-horse-1" }))).toEqual({ error: "Enter your name" });
    expect(await acceptInvite(token, undefined, fd({ name: "Valid Name", password: "short" }))).toEqual({ error: "Password must be at least 8 characters" });
  });
});

describe("assignPath does not reveal accounts in other organisations", () => {
  const form = (a: Awaited<ReturnType<typeof makeOrg>>, email: string) => fd({ pathId: a.path.id, email });

  it("returns a generic error for an email owned by another organisation and creates no invitation", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const foreign = await b.mk("CANDIDATE");
    await loginAs(a.owner.id);
    const res = await assignPath(undefined, form(a, foreign.email));
    expect(res?.error).toBeDefined();
    expect(res?.error).not.toMatch(/another organisation|belongs/i);
    expect(await testDb.invitation.count({ where: { orgId: a.org.id, email: foreign.email } })).toBe(0);
  });

  it("invites an unknown email with the path attached", async () => {
    const a = await makeOrg("a");
    await loginAs(a.owner.id);
    const email = `new-${run}@example.test`;
    const res = await assignPath(undefined, form(a, email));
    expect(res).toMatchObject({ success: true, emailSent: false });
    expect(res?.inviteLink).toContain("/invite/");
    expect(await testDb.invitation.findFirst({ where: { orgId: a.org.id, email, pathId: a.path.id } })).not.toBeNull();
  });

  it("assigns directly to an existing user of the same organisation", async () => {
    const a = await makeOrg("a");
    const candidate = await a.mk("CANDIDATE");
    await loginAs(a.owner.id);
    const res = await assignPath(undefined, form(a, candidate.email));
    expect(res).toMatchObject({ success: true });
    expect(res?.message).toContain(candidate.email);
    expect(await testDb.assignment.count({ where: { userId: candidate.id, pathId: a.path.id } })).toBe(1);
  });

  it("requires a session, the paths:manage role, and a path of the caller's organisation", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    await expect(assignPath(undefined, form(a, "x@example.test"))).rejects.toThrow("REDIRECT:/login");
    await loginAs((await a.mk("MENTOR")).id);
    await expect(assignPath(undefined, form(a, "x@example.test"))).rejects.toThrow(/REDIRECT:/);
    await loginAs(b.owner.id);
    await expect(assignPath(undefined, form(a, "x@example.test"))).rejects.toThrow("Path not found");
  });

  it("rejects an invalid email", async () => {
    const a = await makeOrg("a");
    await loginAs(a.owner.id);
    expect(await assignPath(undefined, form(a, "not-an-email"))).toEqual({ error: "Enter a valid email" });
  });
});
