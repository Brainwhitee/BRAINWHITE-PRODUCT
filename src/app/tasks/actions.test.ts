import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { encrypt, newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { assignTask, createTask } from "./actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;
const DAY = 86400_000;
const start = new Date("2027-01-04T00:00:00Z");
const fetchMock = vi.fn();
const realFetch = globalThis.fetch;

// --- assignTask fixtures (manual assignment) ---
async function makeAssignOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `ast-${run}-${tag}-${n++}` } });
  orgIds.push(org.id);
  const user = (role: string, status = "ACTIVE") =>
    testDb.user.create({ data: { orgId: org.id, name: `${tag}-${role}`, email: `ast-${tag}-${role}-${run}-${n++}@example.test`, role, status } });
  const owner = await user("OWNER");
  const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: owner.id, title: `Path ${tag}`, status: "PUBLISHED" } });
  const task = await testDb.task.create({ data: { orgId: org.id, title: `Pathless ${tag}`, deadlineDay: 5 } });
  const enrol = async (status = "ACTIVE") => {
    const cand = await user("CANDIDATE", status);
    const asg = await testDb.assignment.create({ data: { orgId: org.id, userId: cand.id, pathId: path.id, pathVersion: 1, startDate: start } });
    return { cand, asg };
  };
  return { org, user, owner, path, task, enrol };
}

async function signIn(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}

const assignForm = (data: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(data)) fd.set(k, v);
  return fd;
};

// --- createTask fixtures (GitHub issue creation) ---
async function makeOrg(tag: string, withGithubToken = true) {
  const org = await testDb.organisation.create({
    data: { name: `Org ${tag}`, slug: `tsk-${run}-${tag}`, githubTokenEnc: withGithubToken ? encrypt("org-pat") : null },
  });
  orgIds.push(org.id);
  const project = await testDb.project.create({ data: { orgId: org.id, name: `proj-${tag}` } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: `repo-${tag}`, source: "github", location: `acme/${tag}` } });
  const login = async (role: string) => {
    const user = await testDb.user.create({ data: { orgId: org.id, name: `${tag}-${role}`, email: `${tag}-${role}-${run}-${n++}@example.test`, role } });
    sessionToken = newToken();
    await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
    return user;
  };
  return { org, repo, login };
}

function form(repoId: string, extra: Record<string, string> = {}) {
  const fd = new FormData();
  const base: Record<string, string> = { title: "Fix the flaky test", deadlineDay: "5", difficulty: "EASY", estHours: "3", repoId, createIssue: "on", ...extra };
  for (const [k, v] of Object.entries(base)) fd.set(k, v);
  return fd;
}
const taskCount = (orgId: string) => testDb.task.count({ where: { orgId } });

beforeEach(() => {
  sessionToken = undefined;
  fetchMock.mockReset();
  // Only GitHub is mocked; Prisma talks to the real test database.
  vi.stubGlobal("fetch", ((url: string, init?: RequestInit) =>
    String(url).startsWith("https://api.github.com") ? fetchMock(url, init) : realFetch(url, init)) as typeof fetch);
  vi.stubEnv("ENCRYPTION_KEY", "a".repeat(64));
  vi.stubEnv("GITHUB_TOKEN", "ghp_test_server_token_must_not_be_used");
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("assignTask server action", () => {
  it.each(["OWNER", "MANAGER"])("lets a %s assign a pathless task and persists it with an audit entry", async (role) => {
    const a = await makeAssignOrg("a");
    const staff = role === "OWNER" ? a.owner : await a.user(role);
    const { cand, asg } = await a.enrol();
    await signIn(staff.id);

    const res = await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: asg.id }));
    expect(res).toEqual({ success: true, message: "Task assigned" });

    const rows = await testDb.taskAssignment.findMany({ where: { taskId: a.task.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].assignmentId).toBe(asg.id);
    expect(rows[0].status).toBe("NOT_STARTED");
    expect(rows[0].dueAt.getTime()).toBe(start.getTime() + 5 * DAY);
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id, actorId: staff.id, action: "task.assigned", target: `${a.task.id}:${cand.id}` } })).toBe(1);
    expect(await testDb.notification.count({ where: { userId: cand.id, title: "New task assigned" } })).toBe(1);
  });

  it("prevents assigning the same task to the same person twice, even through another assignment", async () => {
    const a = await makeAssignOrg("a");
    const { cand, asg } = await a.enrol();
    const path2 = await testDb.learningPath.create({ data: { orgId: a.org.id, createdBy: a.owner.id, title: "Second", status: "PUBLISHED" } });
    const asg2 = await testDb.assignment.create({ data: { orgId: a.org.id, userId: cand.id, pathId: path2.id, pathVersion: 1, startDate: start } });
    await signIn(a.owner.id);

    expect(await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: asg.id }))).toMatchObject({ success: true });
    expect(await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: asg.id }))).toEqual({ error: "This person already has this task" });
    expect(await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: asg2.id }))).toEqual({ error: "This person already has this task" });
    expect(await testDb.taskAssignment.count({ where: { taskId: a.task.id } })).toBe(1);
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id, action: "task.assigned" } })).toBe(1);
  });

  it("rejects a candidate assignment or task from another organisation", async () => {
    const a = await makeAssignOrg("a");
    const b = await makeAssignOrg("b");
    const foreign = await b.enrol();
    const own = await a.enrol();
    await signIn(a.owner.id);

    expect(await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: foreign.asg.id }))).toEqual({ error: "Choose an active candidate from your organisation" });
    expect(await assignTask(undefined, assignForm({ taskId: b.task.id, assignmentId: own.asg.id }))).toEqual({ error: "Unknown task" });
    expect(await testDb.taskAssignment.count({ where: { taskId: { in: [a.task.id, b.task.id] } } })).toBe(0);
    expect(await testDb.auditLog.count({ where: { action: "task.assigned", orgId: { in: [a.org.id, b.org.id] } } })).toBe(0);
  });

  it("rejects deactivated candidates, completed assignments and staff assignments", async () => {
    const a = await makeAssignOrg("a");
    const deactivated = await a.enrol("DEACTIVATED");
    const done = await a.enrol();
    await testDb.assignment.update({ where: { id: done.asg.id }, data: { status: "COMPLETED" } });
    const mentor = await a.user("MENTOR");
    const mentorAsg = await testDb.assignment.create({ data: { orgId: a.org.id, userId: mentor.id, pathId: a.path.id, pathVersion: 1, startDate: start } });
    await signIn(a.owner.id);

    for (const id of [deactivated.asg.id, done.asg.id, mentorAsg.id, "does-not-exist"])
      expect(await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: id })), id).toEqual({ error: "Choose an active candidate from your organisation" });
    expect(await testDb.taskAssignment.count({ where: { taskId: a.task.id } })).toBe(0);
  });

  it("rejects missing or oversized input", async () => {
    const a = await makeAssignOrg("a");
    await signIn(a.owner.id);
    expect(await assignTask(undefined, assignForm({ taskId: a.task.id }))).toEqual({ error: "Choose a person to assign" });
    expect(await assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: "x".repeat(65) }))).toEqual({ error: "Choose a person to assign" });
  });

  it("redirects unauthenticated callers to login without writing", async () => {
    const a = await makeAssignOrg("a");
    const { asg } = await a.enrol();
    await expect(assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: asg.id }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await testDb.taskAssignment.count({ where: { taskId: a.task.id } })).toBe(0);
  });

  it.each(["MENTOR", "CANDIDATE"])("forbids the %s role", async (role) => {
    const a = await makeAssignOrg("a");
    const { asg } = await a.enrol();
    await signIn((await a.user(role)).id);
    await expect(assignTask(undefined, assignForm({ taskId: a.task.id, assignmentId: asg.id }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await testDb.taskAssignment.count({ where: { taskId: a.task.id } })).toBe(0);
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id, action: "task.assigned" } })).toBe(0);
  });
});

describe("createTask with createIssue", () => {
  it("persists the real GitHub issue number and url", async () => {
    const { org, repo, login } = await makeOrg("ok");
    await login("MANAGER");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ number: 57, html_url: "https://github.com/acme/ok/issues/57" }), { status: 201 }));
    const res = await createTask(undefined, form(repo.id));
    expect(res?.error).toBeUndefined();
    const task = await testDb.task.findFirstOrThrow({ where: { orgId: org.id } });
    expect(task.issueNumber).toBe(57);
    expect(task.issueUrl).toBe("https://github.com/acme/ok/issues/57");
  });

  it("saves nothing and returns an error without a number when GitHub fails", async () => {
    const { org, repo, login } = await makeOrg("fail");
    await login("OWNER");
    fetchMock.mockResolvedValue(new Response("down", { status: 502 }));
    const res = await createTask(undefined, form(repo.id));
    expect(res?.error).toMatch(/GitHub did not create the issue/);
    expect(res?.error).not.toMatch(/#\d/);
    expect(await taskCount(org.id)).toBe(0);
  });

  it("saves nothing and says GitHub is not connected when the org has no credentials, even with a server token set", async () => {
    const { org, repo, login } = await makeOrg("nc", false);
    await login("OWNER");
    const res = await createTask(undefined, form(repo.id));
    expect(res?.error).toMatch(/not connected/i);
    expect(await taskCount(org.id)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still creates a task without an issue when createIssue is off, with null number and url", async () => {
    const { org, repo, login } = await makeOrg("off", false);
    await login("OWNER");
    const fd = form(repo.id);
    fd.delete("createIssue");
    expect((await createTask(undefined, fd))?.error).toBeUndefined();
    const task = await testDb.task.findFirstOrThrow({ where: { orgId: org.id } });
    expect(task.issueNumber).toBeNull();
    expect(task.issueUrl).toBeNull();
  });

  it("rejects invalid input", async () => {
    const { org, repo, login } = await makeOrg("inv");
    await login("OWNER");
    const res = await createTask(undefined, form(repo.id, { title: "x" }));
    expect(res?.error).toBeTruthy();
    expect(await taskCount(org.id)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated callers and never calls GitHub", async () => {
    const { org, repo } = await makeOrg("anon");
    await expect(createTask(undefined, form(repo.id))).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    expect(await taskCount(org.id)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["MENTOR", "CANDIDATE"])("forbids the %s role", async (role) => {
    const { org, repo, login } = await makeOrg(`r-${role.toLowerCase()}`);
    await login(role);
    await expect(createTask(undefined, form(repo.id))).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    expect(await taskCount(org.id)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("denies a repository from another organisation", async () => {
    const a = await makeOrg("xa");
    const b = await makeOrg("xb");
    await a.login("OWNER");
    const res = await createTask(undefined, form(b.repo.id));
    expect(res?.error).toBe("Unknown repository");
    expect(await taskCount(a.org.id)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});