import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { encrypt, newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createTask } from "./actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;
const fetchMock = vi.fn();
const realFetch = globalThis.fetch;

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
    vi.stubEnv("GITHUB_TOKEN", "");
    const { org, repo, login } = await makeOrg("off");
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
