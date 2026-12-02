import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "crypto";
import { testDb } from "tests/setup";
import { encrypt, newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { requestRepoFormAction } from "./actions";

const tag = () => randomBytes(5).toString("hex");
const orgs: string[] = [];
const users: string[] = [];
const locations: string[] = [];

// GitHub HTTP is the only mocked boundary.
let ghRepos: Record<string, unknown> = {};
const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const key = new URL(String(input)).pathname.replace(/^\/repos\//, "");
  return key in ghRepos ? new Response(JSON.stringify(ghRepos[key]), { status: 200 }) : new Response("{}", { status: 404 });
});
const ghRepo = (fullName: string) => ({
  id: Number.parseInt(randomBytes(3).toString("hex"), 16), full_name: fullName, private: false, visibility: "public",
  archived: false, disabled: false, size: 100, default_branch: "main",
});

async function signIn(linked: boolean) {
  const org = await testDb.organisation.create({ data: { name: "p", slug: `_personal-${tag()}`, kind: "PERSONAL" } });
  orgs.push(org.id);
  const t = tag();
  const user = await testDb.user.create({
    data: {
      orgId: org.id, name: "ada", email: `land-${t}@example.com`, role: "OWNER",
      ...(linked ? { githubUserId: `gh-${t}`, githubUsername: `gh${t}`, githubTokenEnc: encrypt("gho_land") } : {}),
    },
  });
  users.push(user.id);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}
const form = (repo: string) => {
  const fd = new FormData();
  fd.set("repo", repo);
  return fd;
};

beforeEach(() => {
  sessionToken = undefined;
  ghRepos = {};
  fetchMock.mockClear();
  vi.stubEnv("OSS_MODE_ENABLED", "true");
  vi.stubEnv("OSS_DAILY_NEW_REPOS", "1000");
  vi.stubEnv("ENCRYPTION_KEY", "d5".repeat(32));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  const repos = await testDb.repository.findMany({ where: { location: { in: locations } }, select: { projectId: true } });
  await testDb.project.deleteMany({ where: { id: { in: repos.map((r) => r.projectId) } } });
  await testDb.job.deleteMany({ where: { idempotencyKey: { in: locations.map((l) => `oss.index:${l}`) } } });
  await testDb.auditLog.deleteMany({ where: { actorId: { in: users } } });
  await testDb.loginAttempt.deleteMany({ where: { key: { in: users.flatMap((u) => [`oss:new-repo:user:${u}`, `oss:repo-request:user:${u}`]) } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
  users.length = 0;
  locations.length = 0;
});

describe("requestRepoFormAction", () => {
  it("adds the repo, persists a queued job and says honestly that indexing has not started", async () => {
    await signIn(true);
    const name = `acme/land-${tag()}`;
    locations.push(name);
    ghRepos[name] = ghRepo(name);
    const res = await requestRepoFormAction(undefined, form(name));
    expect(res).toEqual({ message: "Queued for indexing. Indexing has not started yet; the repository appears below once it is indexed." });
    const repo = await testDb.repository.findFirstOrThrow({ where: { location: name, visibility: "PUBLIC_SHARED" } });
    expect(repo.syncStatus).toBe("PENDING");
    expect(await testDb.job.count({ where: { idempotencyKey: `oss.index:${name}`, status: "QUEUED" } })).toBe(1);
  });

  it("reports an already indexed repo as indexed", async () => {
    await signIn(true);
    const name = `acme/land-${tag()}`;
    locations.push(name);
    ghRepos[name] = ghRepo(name);
    await requestRepoFormAction(undefined, form(name));
    await testDb.repository.updateMany({ where: { location: name }, data: { syncStatus: "HEALTHY" } });
    expect(await requestRepoFormAction(undefined, form(name))).toEqual({ message: "This repository is already indexed and listed below." });
  });

  it("rejects invalid input, unlinked accounts, signed-out users and a disabled flag", async () => {
    expect(await requestRepoFormAction(undefined, form("acme/x"))).toEqual({ error: "Sign in to add a repository." });
    await signIn(false);
    expect(await requestRepoFormAction(undefined, form("acme/x"))).toEqual({ error: "Connect your GitHub account before adding a repository." });
    await signIn(true);
    expect(await requestRepoFormAction(undefined, form("not a repo"))).toEqual({ error: "Enter a public GitHub repository as owner/name." });
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect(await requestRepoFormAction(undefined, form("acme/x"))).toEqual({ error: "Public repositories are not available." });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
