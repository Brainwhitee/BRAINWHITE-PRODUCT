import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { askMentor } from "./actions";

// Real auth, rate limit and persistence on the test database. Email has no provider configured, so
// sendEmail takes its real "not configured" path (log + EmailLog row).
const orgIds: string[] = [];
const userIds: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function user(orgId: string, role: string) {
  const u = await testDb.user.create({ data: { orgId, name: `${role} ${stamp()}`, email: `${role}-${stamp()}@example.com`, role } });
  userIds.push(u.id);
  return u;
}

async function login(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}

async function setup(withMentor = true) {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `askm-${stamp()}` } });
  orgIds.push(org.id);
  const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Onboarding", createdBy: "test" } });
  const section = await testDb.pathSection.create({ data: { pathId: path.id, title: "Week 1" } });
  const item = await testDb.pathItem.create({ data: { sectionId: section.id, type: "CONTENT", title: "Billing worker" } });
  const candidate = await user(org.id, "CANDIDATE");
  const mentor = withMentor ? await user(org.id, "MENTOR") : null;
  const assignment = await testDb.assignment.create({
    data: { orgId: org.id, userId: candidate.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId: mentor?.id ?? null },
  });
  return { org, item, candidate, mentor, assignment };
}

const input = (s: Awaited<ReturnType<typeof setup>>, question = "Why does the billing worker retry twice?") => ({
  assignmentId: s.assignment.id, itemId: s.item.id, question,
});

beforeEach(() => {
  sessionToken = undefined;
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("APP_URL", "https://app.example.com");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (userIds.length) await testDb.loginAttempt.deleteMany({ where: { key: { in: userIds.map((id) => `ask-mentor:user:${id}`) } } });
  userIds.length = 0;
  if (orgIds.length) await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("askMentor", () => {
  it("notifies the assignment's mentor with the question and lesson link, and audits it", async () => {
    const s = await setup();
    await login(s.candidate.id);
    const res = await askMentor(input(s));
    expect(res).toEqual({ ok: true, mentorName: s.mentor!.name });

    const notes = await testDb.notification.findMany({ where: { userId: { in: [s.mentor!.id, s.candidate.id] } } });
    expect(notes).toHaveLength(1);
    expect(notes[0].userId).toBe(s.mentor!.id);
    expect(notes[0].body).toContain("Why does the billing worker retry twice?");
    expect(notes[0].body).toContain("Billing worker");
    expect(notes[0].body).toContain(`https://app.example.com/learn/${s.assignment.id}/${s.item.id}`);
    expect(await testDb.emailLog.count({ where: { orgId: s.org.id, to: s.mentor!.email } })).toBe(1);
    const log = await testDb.auditLog.findMany({ where: { orgId: s.org.id, action: "mentor.asked" } });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actorId: s.candidate.id, target: `${s.assignment.id}:${s.item.id}` });
  });

  it("returns the honest no-mentor message and writes nothing when no mentor is assigned", async () => {
    const s = await setup(false);
    await login(s.candidate.id);
    expect(await askMentor(input(s))).toEqual({ ok: false, error: "No mentor is assigned yet. Ask your manager." });
    expect(await testDb.notification.count({ where: { user: { orgId: s.org.id } } })).toBe(0);
    expect(await testDb.auditLog.count({ where: { orgId: s.org.id } })).toBe(0);
    expect(await testDb.emailLog.count({ where: { orgId: s.org.id } })).toBe(0);
  });

  it("treats a deactivated mentor as no mentor", async () => {
    const s = await setup();
    await testDb.user.update({ where: { id: s.mentor!.id }, data: { status: "DEACTIVATED" } });
    await login(s.candidate.id);
    expect(await askMentor(input(s))).toEqual({ ok: false, error: "No mentor is assigned yet. Ask your manager." });
    expect(await testDb.notification.count({ where: { userId: s.mentor!.id } })).toBe(0);
  });

  it("rejects invalid input without writing", async () => {
    const s = await setup();
    await login(s.candidate.id);
    for (const bad of [input(s, "   "), input(s, "x".repeat(2001)), { assignmentId: s.assignment.id }, null]) {
      const res = await askMentor(bad);
      expect(res.ok).toBe(false);
    }
    expect(await testDb.notification.count({ where: { userId: s.mentor!.id } })).toBe(0);
  });

  it("denies unauthenticated callers", async () => {
    const s = await setup();
    const res = await askMentor(input(s));
    expect(res.ok).toBe(false);
    expect(await testDb.notification.count({ where: { userId: s.mentor!.id } })).toBe(0);
  });

  it("denies another candidate in the same org, and staff, asking on someone else's assignment", async () => {
    const s = await setup();
    for (const role of ["CANDIDATE", "MANAGER"]) {
      const other = await user(s.org.id, role);
      await login(other.id);
      expect(await askMentor(input(s))).toEqual({ ok: false, error: "This learning path was not found." });
    }
    expect(await testDb.notification.count({ where: { userId: s.mentor!.id } })).toBe(0);
    expect(await testDb.auditLog.count({ where: { orgId: s.org.id } })).toBe(0);
  });

  it("denies cross-org access to an assignment or lesson", async () => {
    const mine = await setup();
    const theirs = await setup();
    await login(mine.candidate.id);
    expect((await askMentor(input(theirs))).ok).toBe(false);
    // own assignment but a lesson from another org's path
    expect(await askMentor({ ...input(mine), itemId: theirs.item.id })).toEqual({ ok: false, error: "This lesson was not found." });
    expect(await testDb.notification.count({ where: { userId: { in: [mine.mentor!.id, theirs.mentor!.id] } } })).toBe(0);
  });

  it("rate limits to 10 questions per hour", async () => {
    const s = await setup();
    await login(s.candidate.id);
    await testDb.loginAttempt.create({ data: { key: `ask-mentor:user:${s.candidate.id}`, failures: 10, windowStartedAt: new Date() } });
    const res = await askMentor(input(s));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/wait/);
    expect(await testDb.notification.count({ where: { userId: s.mentor!.id } })).toBe(0);
  });
});
