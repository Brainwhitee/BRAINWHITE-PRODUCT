import { describe, it, expect, afterEach, vi } from "vitest";
import { testDb } from "../../../tests/setup";
import { encrypt, newToken, sha256 } from "@/lib/crypto";
import { parsePullUrl, suggestedBranch } from "@/lib/domain/pr-link";

// Framework boundary only: the session cookie and Next's cache. Auth, validation and DB code run for real.
const cookie = vi.hoisted(() => ({ token: null as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined), set: () => {}, delete: () => {} }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// GitHub HTTP boundary: GET /repos/{o}/{r}/pulls/{n}. Everything else (auth, DB, status, notifications) runs for real.
const github = vi.hoisted(() => ({ status: 200, login: "cand-gh", state: "open", merged_at: null as string | null, calls: [] as string[] }));
vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
  github.calls.push(`${String(url)} ${new Headers(init?.headers).get("authorization")}`);
  if (github.status !== 200) return new Response("{}", { status: github.status });
  return Response.json({ user: { login: github.login }, state: github.state, merged_at: github.merged_at, title: "Real PR title", head: { ref: "task-1-rate-limit" } });
});

const { linkMyPullRequest } = await import("./actions");
const { processGithubEvent } = await import("@/lib/domain/github");

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];

async function makeOrg(tag: string, { connected = true, githubUsername = "Cand-GH" as string | null } = {}) {
  const org = await testDb.organisation.create({
    data: { name: `Org ${tag}`, slug: `prl-${run}-${tag}`, githubTokenEnc: connected ? encrypt(`ghp_org_${tag}`) : null },
  });
  orgIds.push(org.id);
  const mk = (role: string, n: string) =>
    testDb.user.create({ data: { orgId: org.id, name: `${n} ${tag}`, email: `${n}-${tag}-${run}@example.test`, role } });
  const mentor = await mk("MENTOR", "mentor");
  const cand = await mk("CANDIDATE", "cand");
  await testDb.user.update({ where: { id: cand.id }, data: { githubUsername } });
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
  Object.assign(github, { status: 200, login: "cand-gh", state: "open", merged_at: null, calls: [] });
  const ids = orgIds.splice(0);
  await testDb.pullRequest.deleteMany({ where: { orgId: { in: ids } } });
  await testDb.organisation.deleteMany({ where: { id: { in: ids } } });
});

describe("linkMyPullRequest", () => {
  it("links a PR GitHub confirms is the candidate's, persists it, moves status to IN_REVIEW and notifies the mentor once", async () => {
    const a = await makeOrg("happy");
    await loginAs(a.cand.id);
    // different case than the stored location: owner/name match is case-insensitive
    const url = `https://github.com/${a.repo.location.toLowerCase()}/pull/42/files`;
    expect(await linkMyPullRequest(undefined, form(a.ta.id, url))).toEqual({ message: "Linked PR #42." });

    const pr = await testDb.pullRequest.findFirstOrThrow({ where: { orgId: a.org.id } });
    expect(pr).toMatchObject({ repoFullName: a.repo.location, number: 42, taskAssignmentId: a.ta.id, authorUserId: a.cand.id, state: "open", title: "Real PR title" });
    // asked GitHub with the org's own token
    expect(github.calls).toEqual([`https://api.github.com/repos/${a.repo.location}/pulls/42 Bearer ghp_org_happy`]);
    const ta = await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } });
    expect(ta.status).toBe("IN_REVIEW");
    expect(JSON.parse(ta.history).at(-1)).toMatchObject({ status: "IN_REVIEW", why: "PR #42 linked by candidate" });
    expect(await testDb.notification.count({ where: { userId: a.mentor.id, title: "Pull request ready for review" } })).toBe(1);
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id, action: "task.pr-linked" } })).toBe(1);

    // linking the same PR again is idempotent and does not notify the mentor again
    expect(await linkMyPullRequest(undefined, form(a.ta.id, url))).toEqual({ message: "Linked PR #42." });
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(1);
    expect(await testDb.notification.count({ where: { userId: a.mentor.id } })).toBe(1);
  });

  it("rejects a PR number that GitHub says was opened by someone else, without writing", async () => {
    const a = await makeOrg("notauthor");
    github.login = "someone-else";
    await loginAs(a.cand.id);
    expect(await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/9`))).toEqual({
      error: "This pull request was not opened by your linked GitHub account (@Cand-GH)",
    });
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
    expect(await testDb.notification.count({ where: { userId: a.mentor.id } })).toBe(0);
  });

  it("rejects a PR that does not exist, and reports GitHub errors without writing", async () => {
    const a = await makeOrg("missing");
    await loginAs(a.cand.id);
    github.status = 404;
    expect(await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/404`))).toEqual({
      error: `Pull request #404 was not found in ${a.repo.location}`,
    });
    github.status = 502;
    expect((await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/405`)))?.error).toMatch(/Could not check/);
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("refuses to link when the org has no GitHub connection, writing nothing", async () => {
    const a = await makeOrg("noconn", { connected: false });
    await loginAs(a.cand.id);
    const url = `https://github.com/${a.repo.location}/pull/11`;
    expect((await linkMyPullRequest(undefined, form(a.ta.id, url)))?.error).toMatch(/not connected/i);
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: a.mentor.id } })).toBe(0);
    // no server-token fallback: GitHub was never called
    expect(github.calls).toEqual([]);
  });

  it("refuses to link when the candidate has no linked GitHub username, writing nothing", async () => {
    const a = await makeOrg("nolink", { githubUsername: null });
    await loginAs(a.cand.id);
    const url = `https://github.com/${a.repo.location}/pull/11`;
    expect((await linkMyPullRequest(undefined, form(a.ta.id, url)))?.error).toMatch(/link your github account/i);
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: a.mentor.id } })).toBe(0);
    expect(github.calls).toEqual([]);
  });

  it("lets the confirmed author take over an earlier unconfirmed claim by another candidate", async () => {
    const a = await makeOrg("squat");
    await testDb.pullRequest.create({ data: { orgId: a.org.id, repoFullName: a.repo.location, number: 12, authorUserId: a.other.id, title: "claimed" } });
    await loginAs(a.cand.id);
    expect(await linkMyPullRequest(undefined, form(a.ta.id, `https://github.com/${a.repo.location}/pull/12`))).toEqual({ message: "Linked PR #12." });
    expect(await testDb.pullRequest.findFirstOrThrow({ where: { orgId: a.org.id, number: 12 } })).toMatchObject({ authorUserId: a.cand.id, taskAssignmentId: a.ta.id });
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

  it("does not reveal a cross-org PR row and returns the same response as a nonexistent PR", async () => {
    const a = await makeOrg("cross-a");
    const b = await makeOrg("cross-b");
    const number = 8;
    const bRow = await testDb.pullRequest.create({
      data: { orgId: b.org.id, repoFullName: a.repo.location, number, authorUserId: b.cand.id, taskAssignmentId: b.ta.id, title: "theirs" },
    });
    await loginAs(a.cand.id);
    const url = `https://github.com/${a.repo.location}/pull/${number}`;

    const crossOrg = await linkMyPullRequest(undefined, form(a.ta.id, url));
    expect(crossOrg).toEqual({ error: `Pull request #${number} was not found in ${a.repo.location}` });
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
    expect(await testDb.pullRequest.findUniqueOrThrow({ where: { id: bRow.id } })).toMatchObject({
      orgId: b.org.id, authorUserId: b.cand.id, taskAssignmentId: b.ta.id, title: "theirs",
    });
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
    expect(await testDb.auditLog.count({ where: { orgId: a.org.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: a.mentor.id } })).toBe(0);

    // The same PR number with no row anywhere and a GitHub 404 is the control response.
    await testDb.pullRequest.delete({ where: { id: bRow.id } });
    github.status = 404;
    const missing = await linkMyPullRequest(undefined, form(a.ta.id, url));
    expect(missing).toEqual(crossOrg);
  });
});

describe("pull_request webhook tenant scoping", () => {
  const event = (repo: string, number: number, login: string) => ({
    repository: { full_name: repo },
    pull_request: { number, user: { login }, title: "Work", body: "", state: "open", merged: false, head: { ref: "x" } },
    brainwhite_extra: { files: [], commits: [] },
    action: "opened",
  });

  it("updates an org-scoped PR row and moves its task to IN_REVIEW", async () => {
    const a = await makeOrg("hookok");
    await testDb.pullRequest.create({
      data: { orgId: a.org.id, repoFullName: a.repo.location, number: 21, authorUserId: a.cand.id, taskAssignmentId: a.ta.id, title: "claimed" },
    });
    await processGithubEvent(a.org.id, "pull_request", event(a.repo.location, 21, "cand-gh"));
    expect(await testDb.pullRequest.findFirstOrThrow({ where: { orgId: a.org.id, number: 21 } })).toMatchObject({
      authorUserId: a.cand.id, taskAssignmentId: a.ta.id, title: "Work",
    });
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_REVIEW");
  });

  it("does not read or modify another org's PR row with the same repoFullName and number", async () => {
    const a = await makeOrg("hook-a");
    const b = await makeOrg("hook-b");
    const number = 22;
    const bRow = await testDb.pullRequest.create({
      data: {
        orgId: b.org.id, repoFullName: a.repo.location, number, authorUserId: b.cand.id, taskAssignmentId: b.ta.id,
        title: "B title", body: "B body", reviewRounds: 2, ciStatus: "success",
      },
    });

    const result = await processGithubEvent(a.org.id, "pull_request", event(a.repo.location, number, "cand-gh"));
    expect(result).toBe("ignored: pull request already tracked");
    expect(await testDb.pullRequest.findUniqueOrThrow({ where: { id: bRow.id } })).toMatchObject({
      orgId: b.org.id, repoFullName: a.repo.location, number, authorUserId: b.cand.id, taskAssignmentId: b.ta.id,
      title: "B title", body: "B body", reviewRounds: 2, ciStatus: "success",
    });
    expect(await testDb.pullRequest.count({ where: { orgId: a.org.id } })).toBe(0);
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: a.ta.id } })).status).toBe("IN_PROGRESS");
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: b.ta.id } })).status).toBe("IN_PROGRESS");
  });

  it("does not touch another org's PR row for review or check_run events", async () => {
    const a = await makeOrg("hook-review-a");
    const b = await makeOrg("hook-review-b");
    const number = 23;
    const bRow = await testDb.pullRequest.create({
      data: {
        orgId: b.org.id, repoFullName: a.repo.location, number, authorUserId: b.cand.id, taskAssignmentId: b.ta.id,
        title: "B title", reviewRounds: 0, ciStatus: "pending",
      },
    });

    await processGithubEvent(a.org.id, "pull_request_review", {
      repository: { full_name: a.repo.location },
      pull_request: { number },
      review: { user: { login: "cand-gh" }, state: "changes_requested" },
    });
    await processGithubEvent(a.org.id, "check_run", {
      repository: { full_name: a.repo.location },
      check_run: { pull_requests: [{ number }], conclusion: "success" },
    });

    expect(await testDb.pullRequest.findUniqueOrThrow({ where: { id: bRow.id } })).toMatchObject({
      reviewRounds: 0, ciStatus: "pending", taskAssignmentId: b.ta.id, authorUserId: b.cand.id,
    });
    expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: b.ta.id } })).status).toBe("IN_PROGRESS");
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
