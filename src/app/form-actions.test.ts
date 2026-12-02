import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

// Real session lookup against the test DB; only the Next request context is stubbed.
let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { inviteMember } from "./actions";
import { createTask, reviewTask, setBlocked } from "./tasks/actions";
import { addFeedback } from "./people/actions";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `fa-${stamp()}` } });
  created.push(org.id);
  return org;
}
async function makeUser(orgId: string, role: string) {
  return testDb.user.create({ data: { orgId, name: role, email: `${role.toLowerCase()}-${stamp()}@example.com`, role } });
}
async function signIn(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}
async function makeTaskAssignment(orgId: string, candidateId: string, mentorId: string | null) {
  const path = await testDb.learningPath.create({ data: { orgId, title: "Path", createdBy: candidateId } });
  const a = await testDb.assignment.create({ data: { orgId, userId: candidateId, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId } });
  const task = await testDb.task.create({ data: { orgId, pathId: path.id, title: "Fix the bug" } });
  const ta = await testDb.taskAssignment.create({ data: { assignmentId: a.id, taskId: task.id, dueAt: new Date(Date.now() + 7 * 86400_000), status: "IN_PROGRESS" } });
  return { path, a, task, ta };
}

beforeEach(() => {
  sessionToken = undefined;
  delete process.env.RESEND_API_KEY;
});
afterEach(async () => {
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("inviteMember", () => {
  it("returns a success message and persists the invitation", async () => {
    const org = await makeOrg();
    await signIn((await makeUser(org.id, "MANAGER")).id);
    const email = `new-${stamp()}@example.com`;
    const r = await inviteMember(undefined, form({ email, role: "CANDIDATE" }));
    expect(r?.success).toBe(true);
    expect(r?.message).toContain(email);
    expect(r?.message).toContain("Email is not configured");
    expect(await testDb.invitation.count({ where: { orgId: org.id, email, status: "PENDING" } })).toBe(1);
  });

  it("rejects invalid input without writing", async () => {
    const org = await makeOrg();
    await signIn((await makeUser(org.id, "MANAGER")).id);
    const r = await inviteMember(undefined, form({ email: "nope", role: "CANDIDATE" }));
    expect(r?.error).toBeTruthy();
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(0);
  });

  it.each(["MENTOR", "CANDIDATE"])("denies %s", async (role) => {
    const org = await makeOrg();
    await signIn((await makeUser(org.id, role)).id);
    await expect(inviteMember(undefined, form({ email: `x-${stamp()}@example.com`, role: "CANDIDATE" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("redirects when not signed in", async () => {
    await expect(inviteMember(undefined, form({ email: "a@example.com", role: "CANDIDATE" }))).rejects.toThrow("NEXT_REDIRECT");
  });
});

describe("createTask", () => {
  it("returns a success message and persists the task", async () => {
    const org = await makeOrg();
    await signIn((await makeUser(org.id, "MANAGER")).id);
    const r = await createTask(undefined, form({ title: "Add rate limiting", deadlineDay: "5", difficulty: "EASY", estHours: "3" }));
    expect(r).toEqual({ success: true, message: 'Task "Add rate limiting" created.' });
    expect(await testDb.task.count({ where: { orgId: org.id, title: "Add rate limiting" } })).toBe(1);
  });

  it("denies a mentor", async () => {
    const org = await makeOrg();
    await signIn((await makeUser(org.id, "MENTOR")).id);
    await expect(createTask(undefined, form({ title: "Nope task", deadlineDay: "5", difficulty: "EASY", estHours: "3" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(await testDb.task.count({ where: { orgId: org.id } })).toBe(0);
  });
});

describe("reviewTask", () => {
  it("returns success for a mentor and records the verdict", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const mentor = await makeUser(org.id, "MENTOR");
    const { ta } = await makeTaskAssignment(org.id, cand.id, mentor.id);
    await signIn(mentor.id);
    const r = await reviewTask(undefined, form({ id: ta.id, verdict: "changes", comment: "rename it" }));
    expect(r).toEqual({ success: true, message: "Changes requested." });
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("CHANGES_REQUESTED");
  });

  it("denies a candidate", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const { ta } = await makeTaskAssignment(org.id, cand.id, null);
    await signIn(cand.id);
    await expect(reviewTask(undefined, form({ id: ta.id, verdict: "approve" }))).rejects.toThrow("NEXT_REDIRECT");
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("IN_PROGRESS");
  });

  it("does not touch another org's task", async () => {
    const org = await makeOrg();
    const other = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const { ta } = await makeTaskAssignment(org.id, cand.id, null);
    await signIn((await makeUser(other.id, "MANAGER")).id);
    const r = await reviewTask(undefined, form({ id: ta.id, verdict: "approve" }));
    expect(r?.error).toBe("Task not found");
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("IN_PROGRESS");
  });
});

describe("setBlocked", () => {
  it("returns success for the candidate and notifies the mentor", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const mentor = await makeUser(org.id, "MENTOR");
    const { ta } = await makeTaskAssignment(org.id, cand.id, mentor.id);
    await signIn(cand.id);
    const r = await setBlocked(undefined, form({ id: ta.id, reason: "No DB access" }));
    expect(r).toEqual({ success: true, message: "Flagged as blocked. Your mentor has been notified." });
    const row = await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } });
    expect(row.status).toBe("BLOCKED");
    expect(row.blockedReason).toBe("No DB access");
    expect(await testDb.notification.count({ where: { userId: mentor.id } })).toBe(1);

    const r2 = await setBlocked(undefined, form({ id: ta.id }));
    expect(r2).toEqual({ success: true, message: "Marked as unblocked." });
  });

  it("denies someone who is not the assigned candidate", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const { ta } = await makeTaskAssignment(org.id, cand.id, null);
    await signIn((await makeUser(org.id, "MANAGER")).id);
    const r = await setBlocked(undefined, form({ id: ta.id, reason: "x" }));
    expect(r?.error).toBe("Task not found");
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe("IN_PROGRESS");
  });
});

describe("addFeedback", () => {
  it("returns success and persists the feedback", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const mentor = await makeUser(org.id, "MENTOR");
    const { a } = await makeTaskAssignment(org.id, cand.id, mentor.id);
    await signIn(mentor.id);
    const r = await addFeedback(undefined, form({ assignmentId: a.id, communication: "4", notes: "Good start", shared: "on" }));
    expect(r).toEqual({ success: true, message: "Feedback saved." });
    const fb = await testDb.mentorFeedback.findFirstOrThrow({ where: { assignmentId: a.id } });
    expect(fb.authorId).toBe(mentor.id);
    expect(JSON.parse(fb.rubric)).toEqual({ communication: 4 });
    expect(fb.visibility).toBe("SHARED");
  });

  it("denies a candidate", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const { a } = await makeTaskAssignment(org.id, cand.id, null);
    await signIn(cand.id);
    await expect(addFeedback(undefined, form({ assignmentId: a.id, notes: "x" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(await testDb.mentorFeedback.count({ where: { assignmentId: a.id } })).toBe(0);
  });

  it("does not write to another org's assignment", async () => {
    const org = await makeOrg();
    const other = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    const { a } = await makeTaskAssignment(org.id, cand.id, null);
    await signIn((await makeUser(other.id, "MENTOR")).id);
    const r = await addFeedback(undefined, form({ assignmentId: a.id, notes: "x" }));
    expect(r?.error).toBe("Assignment not found");
    expect(await testDb.mentorFeedback.count({ where: { assignmentId: a.id } })).toBe(0);
  });
});
