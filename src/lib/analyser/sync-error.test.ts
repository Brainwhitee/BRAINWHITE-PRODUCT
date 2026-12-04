import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { classifySyncError, describeErrorForLog, SYNC_ERROR_TEXT } from "./sync-error";
import { syncRepository } from "./pipeline";
import { syncAuto } from "./incremental";

const SECRET = "ghp_SECRETTOKEN1234567890abcdef";
const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];

describe("classifySyncError", () => {
  it.each([
    [new Error("GitHub rate limit reached, resets in about 5 min. Set GITHUB_TOKEN to raise the limit."), SYNC_ERROR_TEXT.rateLimit],
    [new Error("GitHub download failed (404). Check owner/name, branch and access permissions."), SYNC_ERROR_TEXT.download],
    [new Error("GitHub fetch failed for src/a.ts (500)"), SYNC_ERROR_TEXT.download],
    [new TypeError("fetch failed"), SYNC_ERROR_TEXT.download],
    [Object.assign(new Error("Repository is too large to import."), { code: "REPO_TOO_LARGE" }), SYNC_ERROR_TEXT.tooLarge],
    [new Error("GitHub source must look like owner/name"), SYNC_ERROR_TEXT.location],
    [new Error("Local folder sources are disabled (set ALLOW_LOCAL_REPOS=true for dev)"), SYNC_ERROR_TEXT.localDisabled],
    [new Error(`ENOENT: no such file or directory, access '/srv/${SECRET}'`), SYNC_ERROR_TEXT.unknown],
    [new Error(`connect postgresql://user:${SECRET}@db.internal:5432/x`), SYNC_ERROR_TEXT.unknown],
    ["string thrown", SYNC_ERROR_TEXT.unknown],
    [undefined, SYNC_ERROR_TEXT.unknown],
  ])("maps %s to a fixed text", (e, text) => {
    expect(classifySyncError(e)).toBe(text);
  });

  it("never returns any part of an unknown message", () => {
    expect(classifySyncError(new Error(SECRET))).not.toContain("ghp_");
  });
});

describe("describeErrorForLog", () => {
  it("keeps name and code but drops the message", () => {
    const e = Object.assign(new Error(`bad ${SECRET}`), { code: "ENOENT" });
    expect(describeErrorForLog(e)).toBe("Error (ENOENT)");
    expect(describeErrorForLog(new TypeError(`x ${SECRET}`))).toBe("TypeError");
    expect(describeErrorForLog("oops")).not.toContain("oops");
  });
});

async function makeRepo(tag: string, source: string, location: string, extra: object = {}) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `sre-${run}-${tag}` } });
  orgIds.push(org.id);
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  return testDb.repository.create({ data: { orgId: org.id, projectId: project.id, source, location, branch: "main", name: "r", ...extra } });
}

describe("SyncRun.error persisted by the real pipeline", () => {
  let logged: string;
  beforeEach(() => {
    logged = "";
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
      logged += a.map(String).join(" ") + "\n";
    });
    delete process.env.ALLOW_LOCAL_REPOS;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    delete process.env.ALLOW_LOCAL_REPOS;
    await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
  });

  it("stores a fixed text for a disabled local source", async () => {
    const repo = await makeRepo("loc", "local", `/srv/${SECRET}`);
    const id = await syncRepository(repo.id);
    const row = await testDb.syncRun.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("FAILED");
    expect(row.error).toBe(SYNC_ERROR_TEXT.localDisabled);
  });

  it("does not store or log the raw message of an unexpected error (path and secret)", async () => {
    process.env.ALLOW_LOCAL_REPOS = "true";
    const repo = await makeRepo("enoent", "local", `/nonexistent/${SECRET}`);
    const id = await syncRepository(repo.id);
    const row = await testDb.syncRun.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("FAILED");
    expect(row.error).toBe(SYNC_ERROR_TEXT.unknown);
    expect(row.error).not.toContain("nonexistent");
    expect(logged).toContain("[pipeline] Repository sync failed:");
    expect(logged).toContain("ENOENT");
    expect(logged).not.toContain(SECRET);
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("FAILED");
  });

  it("stores a fixed text for a failed incremental run and falls back to a full sync", async () => {
    const repo = await makeRepo("inc", "local", "/srv/x", { lastSyncedSha: "abc123" });
    await testDb.file.create({ data: { repoId: repo.id, path: "src/a.ts", language: "typescript", contentHash: "h" } });
    const fetchFile = async () => {
      throw new Error(`HTTP 500 for https://x.test/?token=${SECRET}`);
    };
    await syncAuto(repo.id, { added: [], removed: [], modified: ["src/a.ts"], before: "abc123", after: "def456" }, fetchFile);
    const runs = await testDb.syncRun.findMany({ where: { repoId: repo.id }, orderBy: { startedAt: "asc" } });
    expect(runs.length).toBeGreaterThanOrEqual(1);
    for (const r of runs) {
      expect(r.status).toBe("FAILED");
      expect(Object.values(SYNC_ERROR_TEXT)).toContain(r.error);
      expect(r.error).not.toContain(SECRET);
    }
    expect(runs[0].error).toBe(SYNC_ERROR_TEXT.incremental);
    expect(logged).not.toContain(SECRET);
  });
});