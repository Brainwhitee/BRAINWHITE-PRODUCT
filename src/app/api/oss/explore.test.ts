import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";
import { listIndexedPublicRepos } from "@/lib/domain/oss-explore";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { GET as graphGET } from "./graph/route";
import { GET as codeGET } from "./code/route";

const tag = () => randomBytes(5).toString("hex");
const orgs: string[] = [];
const projects: string[] = [];

async function signIn(role: "OWNER" | "CANDIDATE" = "OWNER") {
  const org = await testDb.organisation.create({ data: { name: "p", slug: `_personal-${tag()}`, kind: "PERSONAL" } });
  orgs.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: "ada", email: `ex-${tag()}@example.com`, role } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

// shared = SYSTEM org + PUBLIC_SHARED. A team repo is created with PUBLIC_SHARED visibility too, to prove the
// owning org (not the column alone) decides.
async function mkRepo(opts: { shared: boolean; syncStatus?: string }) {
  const orgId = opts.shared
    ? (await getOrCreateSystemOrg(testDb)).id
    : (await testDb.organisation.create({ data: { name: "t", slug: `team-${tag()}` } })).id;
  if (!opts.shared) orgs.push(orgId);
  const project = await testDb.project.create({ data: { orgId, name: "P" } });
  projects.push(project.id);
  const repo = await testDb.repository.create({
    data: {
      orgId, projectId: project.id, name: `acme/w-${tag()}`, source: "github", location: `acme/w-${tag()}`,
      visibility: "PUBLIC_SHARED", syncStatus: opts.syncStatus ?? "HEALTHY", summary: "A web framework", lastSyncedSha: "abc1234def",
    },
  });
  const mod = await testDb.module.create({ data: { repoId: repo.id, name: "src", path: "src" } });
  await testDb.file.create({
    data: { repoId: repo.id, moduleId: mod.id, path: "src/app.ts", language: "typescript", contentHash: "h", content: "export const app = 1;\n", lineCount: 1 },
  });
  return repo;
}

const graph = (q: Record<string, string>) => graphGET(new NextRequest(`http://localhost/api/oss/graph?${new URLSearchParams(q)}`));
const code = (q: Record<string, string>) => codeGET(new NextRequest(`http://localhost/api/oss/code?${new URLSearchParams(q)}`));

beforeEach(() => {
  sessionToken = undefined;
  vi.stubEnv("OSS_MODE_ENABLED", "true");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.project.deleteMany({ where: { id: { in: projects.splice(0) } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
});

describe("OSS explorer read path", () => {
  it("serves the module graph, full map and file content of a shared public repo", async () => {
    await signIn("CANDIDATE");
    const repo = await mkRepo({ shared: true });
    const g = await graph({ repoId: repo.id, level: "module" });
    expect(g.status).toBe(200);
    expect(JSON.stringify(await g.json())).toContain("src");
    expect((await graph({ repoId: repo.id, level: "full" })).status).toBe(200);
    const c = await code({ repoId: repo.id, path: "src/app.ts" });
    expect(c.status).toBe(200);
    expect(await c.json()).toMatchObject({ path: "src/app.ts", content: "export const app = 1;\n", commit: "abc1234def" });
  });

  it("denies a team repo even when its visibility column says PUBLIC_SHARED", async () => {
    await signIn();
    const team = await mkRepo({ shared: false });
    expect((await graph({ repoId: team.id })).status).toBe(404);
    expect((await code({ repoId: team.id, path: "src/app.ts" })).status).toBe(404);
  });

  it("is a 404 when the flag is off, even for a shared repo", async () => {
    await signIn();
    const repo = await mkRepo({ shared: true });
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect((await graph({ repoId: repo.id })).status).toBe(404);
    expect((await code({ repoId: repo.id, path: "src/app.ts" })).status).toBe(404);
  });

  it("requires a session and valid input", async () => {
    const repo = await mkRepo({ shared: true });
    expect((await graph({ repoId: repo.id })).status).toBe(401);
    expect((await code({ repoId: repo.id, path: "src/app.ts" })).status).toBe(401);
    await signIn();
    expect((await graph({ repoId: repo.id, level: "everything" })).status).toBe(400);
    expect((await code({ repoId: repo.id })).status).toBe(400);
    expect((await code({ repoId: repo.id, path: "missing.ts" })).status).toBe(404);
  });
});

describe("listIndexedPublicRepos", () => {
  it("lists only indexed shared repos, never team repos or repos still queued", async () => {
    const indexed = await mkRepo({ shared: true });
    const queued = await mkRepo({ shared: true, syncStatus: "PENDING" });
    const team = await mkRepo({ shared: false });
    const ids = (await listIndexedPublicRepos(testDb)).map((r) => r.id);
    expect(ids).toContain(indexed.id);
    expect(ids).not.toContain(queued.id);
    expect(ids).not.toContain(team.id);
    const item = (await listIndexedPublicRepos(testDb)).find((r) => r.id === indexed.id);
    expect(item).toMatchObject({ name: indexed.name, description: "A web framework" });
  });

  it("returns nothing when the flag is off", async () => {
    await mkRepo({ shared: true });
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect(await listIndexedPublicRepos(testDb)).toEqual([]);
  });
});
