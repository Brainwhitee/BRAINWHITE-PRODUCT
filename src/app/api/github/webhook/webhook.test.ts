import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";
import { POST } from "./route";

const tag = () => randomBytes(5).toString("hex");
const projects: string[] = [];
const orgs: string[] = [];

async function mkRepo(orgId: string, location: string, branch: string, visibility: "PRIVATE" | "PUBLIC_SHARED") {
  const project = await testDb.project.create({ data: { orgId, name: "P" } });
  projects.push(project.id);
  return testDb.repository.create({
    data: { orgId, projectId: project.id, name: location, source: "github", location, branch, visibility, syncStatus: "HEALTHY", lastSyncedSha: "a".repeat(40) },
  });
}

const push = (location: string, branch: string) =>
  POST(new NextRequest("http://localhost/api/github/webhook", {
    method: "POST",
    headers: { "x-github-event": "push" },
    body: JSON.stringify({ ref: `refs/heads/${branch}`, before: "a".repeat(40), after: "b".repeat(40), repository: { full_name: location }, commits: [] }),
  }));

beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", "");
  vi.stubEnv("AUTO_SYNC_ON_PUSH", "true");
  // Any GitHub call would mean a sync started; fail it loudly instead of reaching the network.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("unexpected", { status: 500 })));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await testDb.project.deleteMany({ where: { id: { in: projects.splice(0) } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
});

describe("POST /api/github/webhook with shared OSS repos", () => {
  it("ignores a push for a SYSTEM-owned shared copy: no event handling, no sync", async () => {
    const system = await getOrCreateSystemOrg(testDb);
    const location = `acme/oss-${tag()}`;
    const repo = await mkRepo(system.id, location, "main", "PUBLIC_SHARED");
    const res = await push(location, "main");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, results: [] });
    expect(fetch).not.toHaveBeenCalled();
    expect(await testDb.syncRun.count({ where: { repoId: repo.id } })).toBe(0);
    expect(await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).toMatchObject({ syncStatus: "HEALTHY" });
  });

  it("ignores a PUBLIC_SHARED repo outside the SYSTEM org but still handles a team repo at the same location", async () => {
    const location = `acme/mixed-${tag()}`;
    const team = await testDb.organisation.create({ data: { name: "t", slug: `team-${tag()}` } });
    const other = await testDb.organisation.create({ data: { name: "o", slug: `team-${tag()}` } });
    orgs.push(team.id, other.id);
    // Tracks a different branch, so the event is handled but no sync is scheduled for it.
    await mkRepo(team.id, location, "develop", "PRIVATE");
    await mkRepo(other.id, location, "main", "PUBLIC_SHARED");
    const res = await push(location, "main");
    const body = (await res.json()) as { ok: boolean; results: string[] };
    expect(body.ok).toBe(true);
    expect(body.results).toHaveLength(1);
    expect(body.results).not.toContain("sync: scheduled");
    expect(fetch).not.toHaveBeenCalled();
  });
});
