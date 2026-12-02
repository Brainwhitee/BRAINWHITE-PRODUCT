import { describe, it, expect, afterEach, vi } from "vitest";
import { testDb } from "../../../tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { parsePullUrl, suggestedBranch } from "@/lib/domain/pr-link";

// Framework boundary only: the session cookie and Next's cache. Auth, validation and DB code run for real.
const cookie = vi.hoisted(() => ({ token: null as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined), set: () => {}, delete: () => {} }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { linkMyPullRequest } = await import("./actions");

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `prl-${run}-${tag}` } });
  orgIds.push(org.id);
  const mk = (role: string, n: string) =>
    testDb.user.create({ data: { orgId: org.id, name: `${n} ${tag}`, email: `${n}-${tag}-${run}@example.test`, role } });
  const mentor = await mk("MENTOR", "mentor");
  const cand = await mk("CANDIDATE", "cand");
  const other = await mk("CANDIDATE", "other");
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await testDb.repository.create({
    data: { orgId: org.id, projectId: project.id, name: "app", source: "github", location: `Acme-${run}/App-${tag}` },
  });
  const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Path", createdBy: mentor.id } });
  const assignment = await testDb.assignment.create({
    data: { orgId: org.id, userId: cand.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId: mentor.id },
  });
  const task = await testDb.task.create({ data: { orgId: org.id, pathId: path.id, title: "Add rate limit", repoId: repo.id } });
  const ta = await testDb.taskAssignment.create({
    data: { assignmentId: assignment.id, taskId: task.id, dueAt: new Date(Date.now() + 7 * 86400_000), status: "IN_PROGRESS" },
  });
  return { org, mentor, cand, other, repo, ta };
}

async function loginAs(userId: string) {
  const token = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
  cookie.token = token;
}

const form = (id: string, url: string) => {
  const fd = new FormData();
  fd.set("id", id);
  fd.set("url", url);
  return fd;
};

afterEach(async () => {
  cookie.token = null;
  const ids = orgIds.splice(0);
  await testDb.pullRequest.deleteMany({ where: { orgId: { in: ids } } });
  await testDb.organisation.deleteMany({ where: { id: { in: ids } } });
});

describe("linkMyPullRequest", () => {
  it("links a PR in the task repo, persists it, moves status to IN_REVIEW and notifies the mentor", async () => {
    const a = await makeOrg("happy");
    await loginAs(a.cand.id);
    // different case than the stored location: owner/name match is case-insensitive
    const url = `https://github.com/${a.repo.location.toLowerCase()}/pull/42/files`;
    expect(await linkMyPullRequest(undefined, form(a.ta.id, url))).toEqual({ message: "Linked PR #42." });

    const pr = await testDb.pullRequest.findFirstOrThrow({ where: { orgId: a.org.id } });
    expect(pr).toMatchObject({ repoFullName: a.repo.location, number: 42, taskAssignmentId: a.ta.id, authorUserId: a.cand.id, state: "open" });
    const ta = await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } });
    expect(ta.status).toBe("IN_REVIEW");
    expect(JSON.parse(ta.history).at(-1)).toMatchObject({ status: "IN_REVIEW", why: "PR #42 linked by candidate" });
    expect(await testDb.notification.count({ where: { userId: a.mentor.id, title: "Pull request ready for review" } })).toBe(1);
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id, action: "task.pr-linked" } })).toBe(1);

    // linking the same PR again is idempotent
    expect(await linkMyPullRequest(undefined, form(a.ta.id, url))).toEqual({ message: "Linked PR #42." });
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(1);
  });

  it("rejects a PR from a different repository", async () => {
    const a = await makeOrg("foreign");
    await loginAs(a.cand.id);
    const r = await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/evil-${run}/app/pull/1`));
    expect(r).toEqual({ error: `The pull request must be in ${a.repo.location}` });
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
  });

  it("rejects URLs that are not GitHub pull requests", async () => {
    const a = await makeOrg("nonpr");
    await loginAs(a.cand.id);
    for (const url of [
      `https://github.com/${a.repo.location}/issues/3`,
      `https://github.com/${a.repo.location}`,
      `http://github.com/${a.repo.location}/pull/3`,
      `https://github.com.evil.test/${a.repo.location}/pull/3`,
      `https://gitlab.com/${a.repo.location}/pull/3`,
      "not a url",
    ]) {
      expect((await linkMyPullRequest(undefined, form(a.ta.id, url)))?.error).toMatch(/GitHub pull request URL/);
    }
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("redirects an unauthenticated caller to login without writing", async () => {
    const a = await makeOrg("anon");
    await expect(linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/5`))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("denies a same-org user who is not assigned to the task", async () => {
    const a = await makeOrg("notmine");
    for (const u of [a.other, a.mentor]) {
      await loginAs(u.id);
      expect(await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/6`))).toEqual({ error: "Task not found" });
    }
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("denies a user from another organisation", async () => {
    const a = await makeOrg("victim");
    const b = await makeOrg("attacker");
    await loginAs(b.cand.id);
    expect(await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/7`))).toEqual({ error: "Task not found" });
    expect(await testDb.pullRequest.count({ where: { orgId: { in: [a.org.id, b.org.id] } } })).toBe(0);
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
  });

  it("refuses to take over a PR already linked to another task", async () => {
    const a = await makeOrg("taken");
    await testDb.pullRequest.create({
      data: { orgId: a.org.id, repoFullName: a.repo.location, number: 8, authorUserId: a.other.id, title: "theirs" },
    });
    await loginAs(a.cand.id);
    expect(await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/8`))).toEqual({
      error: "This pull request is already linked to another task",
    });
  });
});

describe("pr-link helpers", () => {
  it("parses only github.com pull URLs", () => {
    expect(parsePullUrl("https://github.com/o/r/pull/12?x=1")).toEqual({ repo: "o/r", number: 12 });
    expect(parsePullUrl("https://github.com/../r/pull/1")).toBeNull();
    expect(parsePullUrl("https://github.com/o/r/pull/0")).toBeNull();
  });

  it("derives a branch from the task", () => {
    expect(suggestedBranch({ title: "Add rate limit to /login!", issueNumber: 14 })).toBe("task-14-add-rate-limit-to-login");
    expect(suggestedBranch({ title: "!!!", issueNumber: null })).toBe("task-work");
  });
});
