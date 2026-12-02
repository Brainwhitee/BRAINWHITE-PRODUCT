import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "crypto";
import { testDb } from "tests/setup";
import { encrypt, newToken, sha256 } from "@/lib/crypto";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { linkPullRequestAction, openSandboxAction, startContributionAction } from "./actions";
import { loadOssRepoPage } from "./load";

const tag = () => randomBytes(5).toString("hex");
const orgs: string[] = [];
const projects: string[] = [];
const users: string[] = [];

// GitHub HTTP is the only mocked boundary.
let gh: Record<string, unknown> = {};
const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const path = new URL(String(input)).pathname;
  return path in gh ? new Response(JSON.stringify(gh[path]), { status: 200 }) : new Response("{}", { status: 404 });
});

async function signIn(login = "ada") {
  const org = await testDb.organisation.create({ data: { name: "p", slug: `_personal-${tag()}`, kind: "PERSONAL" } });
  orgs.push(org.id);
  const user = await testDb.user.create({
    data: { orgId: org.id, name: login, email: `oa-${tag()}@example.com`, role: "OWNER", githubUsername: login, githubTokenEnc: encrypt(`gho_${login}`) },
  });
  users.push(user.id);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}
async function mkRepo(shared = true) {
  const orgId = shared ? (await getOrCreateSystemOrg(testDb)).id : (await testDb.organisation.create({ data: { name: "t", slug: `team-${tag()}` } })).id;
  if (!shared) orgs.push(orgId);
  const project = await testDb.project.create({ data: { orgId, name: "P" } });
  projects.push(project.id);
  return testDb.repository.create({
    data: { orgId, projectId: project.id, name: "w", source: "github", location: `acme/w-${tag()}`, visibility: shared ? "PUBLIC_SHARED" : "PRIVATE" },
  });
}
const form = (o: Record<string, string | number>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, String(v));
  return fd;
};
const digest = (p: Promise<unknown>) => p.then(() => "resolved", (e: { digest?: string }) => e.digest ?? String(e));

beforeEach(() => {
  sessionToken = undefined;
  gh = {};
  vi.stubEnv("OSS_MODE_ENABLED", "true");
  vi.stubEnv("ENCRYPTION_KEY", "d4".repeat(32));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await testDb.loginAttempt.deleteMany({ where: { key: { in: users.map((u) => `oss:contrib:${u}`) } } });
  await testDb.project.deleteMany({ where: { id: { in: projects.splice(0) } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
  users.length = 0;
});

describe("OSS contribution actions", () => {
  it("starts a contribution, persists it and writes an audit entry", async () => {
    const [me, repo] = [await signIn(), await mkRepo()];
    gh[`/repos/${repo.location}/issues/4`] = { number: 4, title: "Fix typo", state: "open", updated_at: "2026-12-01T00:00:00Z", labels: [] };
    expect(await startContributionAction(undefined, form({ repoId: repo.id, issueNumber: 4 }))).toBeUndefined();
    const row = await testDb.contribution.findFirstOrThrow({ where: { userId: me.id, repoId: repo.id } });
    expect(row).toMatchObject({ issueNumber: 4, issueTitle: "Fix typo", status: "EXPLORING" });
    expect(await testDb.auditLog.count({ where: { actorId: me.id, action: "oss.contribution.started", target: row.id } })).toBe(1);
  });

  it("redirects signed-out callers to login and writes nothing", async () => {
    const repo = await mkRepo();
    expect(await digest(startContributionAction(undefined, form({ repoId: repo.id, issueNumber: 4 })))).toMatch(/NEXT_REDIRECT;.*\/login/);
    expect(await testDb.contribution.count({ where: { repoId: repo.id } })).toBe(0);
  });

  it("refuses TEAM repos, a disabled flag and invalid input", async () => {
    const [me, team, pub] = [await signIn(), await mkRepo(false), await mkRepo()];
    expect(await startContributionAction(undefined, form({ repoId: team.id, issueNumber: 1 }))).toEqual({ error: "Repository not found" });
    expect(await startContributionAction(undefined, form({ repoId: pub.id, issueNumber: "x" }))).toEqual({ error: "Invalid issue" });
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect(await startContributionAction(undefined, form({ repoId: pub.id, issueNumber: 1 }))).toEqual({ error: "Repository not found" });
    expect(await testDb.contribution.count({ where: { userId: me.id } })).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("links the user's PR, refuses a foreign repo, and opens the sandbox for the owner only", async () => {
    const [me, repo] = [await signIn(), await mkRepo()];
    const c = await testDb.contribution.create({ data: { userId: me.id, repoId: repo.id, issueNumber: 2, issueTitle: "t" } });
    gh[`/repos/${repo.location}/pulls/9`] = { state: "open", merged_at: null, user: { login: "ada" } };
    const base = { repoId: repo.id, contributionId: c.id };
    expect(await linkPullRequestAction(undefined, form({ ...base, prUrl: "https://github.com/other/repo/pull/9" }))).toEqual({ error: `That pull request is not on ${repo.location}` });
    expect(await linkPullRequestAction(undefined, form({ ...base, prUrl: `https://github.com/${repo.location}/pull/9` }))).toEqual({ message: "Pull request linked" });
    expect(await testDb.contribution.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: "PR_OPENED", prNumber: 9 });

    const fresh = await testDb.contribution.create({ data: { userId: me.id, repoId: repo.id, issueNumber: 3, issueTitle: "t" } });
    expect(await digest(openSandboxAction(form({ contributionId: fresh.id, target: "codespaces" })))).toContain(`https://codespaces.new/${repo.location}`);
    expect((await testDb.contribution.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe("SANDBOX_OPENED");

    await signIn("eve");
    expect(await digest(openSandboxAction(form({ contributionId: c.id, target: "githubdev" })))).toMatch(/404/);
  });
});

describe("loadOssRepoPage (/oss/[repoId])", () => {
  it("returns null (404) when signed out, the flag is off or the repo is not a shared public repo", async () => {
    const [me, team, pub] = [await signIn(), await mkRepo(false), await mkRepo()];
    expect(await loadOssRepoPage(null, pub.id)).toBeNull();
    expect(await loadOssRepoPage(me, team.id)).toBeNull();
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect(await loadOssRepoPage(me, pub.id)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the user's contributions, starter issues and devcontainer state", async () => {
    const [me, other, pub] = [await signIn(), await signIn("eve"), await mkRepo()];
    await testDb.contribution.create({ data: { userId: me.id, repoId: pub.id, issueNumber: 5, issueTitle: "mine" } });
    await testDb.contribution.create({ data: { userId: other.id, repoId: pub.id, issueNumber: 6, issueTitle: "theirs" } });
    gh[`/repos/${pub.location}/issues`] = [{ number: 5, title: "mine", state: "open", updated_at: "2026-12-01T00:00:00Z", labels: [] }];
    const data = await loadOssRepoPage(me, pub.id);
    expect(data?.contributions.map((c) => c.issueTitle)).toEqual(["mine"]);
    expect(data?.issues.map((i) => i.number)).toEqual([5]);
    expect(data?.devcontainer).toBe(false);
    expect(data?.issuesError).toBeNull();
  });
});