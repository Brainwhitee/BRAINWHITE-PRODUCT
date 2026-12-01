import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { requestRepoSync, REPO_SYNC_JOB } from "@/lib/domain/repo-sync";
import { registerJobHandlers } from "@/lib/jobs/handlers/repo-sync";
import { runDueJobs } from "@/lib/jobs/runner";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));

// Only the GitHub download boundary is mocked; the real pipeline, database and job runner run.
const loadSource = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analyser/source", () => ({ loadSource }));
// LLM boundary: no provider call may leave the test process, so the pipeline takes its heuristic path.
const callAi = vi.hoisted(() => vi.fn(async () => ({ text: null })));
vi.mock("@/lib/ai", async (orig) => ({ ...(await orig<typeof import("@/lib/ai")>()), isAiConfigured: () => false, callAi }));

import { addRepository, syncNow } from "./actions";

const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const orgs: string[] = [];
let fixture: string;

async function makeOrg(role: string) {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `rsync-${s}` } });
  orgs.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.com`, role } });
  const token = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "r", source: "github", location: "o/r", branch: "main" } });
  return { org, user, token, repo };
}
const form = (id: string) => {
  const fd = new FormData();
  fd.set("id", id);
  return fd;
};
const jobsOf = (orgId: string) => testDb.job.findMany({ where: { orgId, type: REPO_SYNC_JOB } });
// The DB clock default for nextAttemptAt can be slightly ahead of the host: make queued jobs due.
const makeDue = () => testDb.job.updateMany({ where: { type: REPO_SYNC_JOB, status: "QUEUED" }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });
const runJobs = async () => {
  await makeDue();
  return runDueJobs({ budgetMs: 120_000, maxJobs: 5, types: [REPO_SYNC_JOB] });
};

beforeAll(async () => {
  registerJobHandlers();
  fixture = await fs.mkdtemp(path.join(os.tmpdir(), "bw-rsync-"));
  await fs.writeFile(path.join(fixture, "index.ts"), "export const a = 1;\n");
});
afterAll(() => fs.rm(fixture, { recursive: true, force: true }));
beforeEach(() => {
  sessionToken = undefined;
  loadSource.mockReset();
  loadSource.mockImplementation(async () => ({
    root: fixture,
    files: [{ path: "index.ts", size: 20, abs: path.join(fixture, "index.ts") }],
    sha: "abc123",
    cleanup: async () => {},
  }));
});
afterEach(async () => {
  if (orgs.length) await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
});

describe("syncNow enqueues a repo.sync job", () => {
  it("persists exactly one job on double submit and marks the repo PENDING", async () => {
    const { org, token, repo } = await makeOrg("MANAGER");
    sessionToken = token;
    await testDb.repository.update({ where: { id: repo.id }, data: { syncStatus: "HEALTHY" } });
    await Promise.all([syncNow(form(repo.id)), syncNow(form(repo.id))]);
    await syncNow(form(repo.id));
    const jobs = await jobsOf(org.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: "QUEUED", maxAttempts: 3 });
    expect(JSON.parse(jobs[0].payload)).toEqual({ repositoryId: repo.id });
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("PENDING");
    expect(await testDb.syncRun.count({ where: { repoId: repo.id } })).toBe(0); // queued, not run
  });

  it("rejects an unauthenticated caller", async () => {
    const { org, repo } = await makeOrg("MANAGER");
    await expect(syncNow(form(repo.id))).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(await jobsOf(org.id)).toHaveLength(0);
  });

  it.each(["MENTOR", "CANDIDATE"])("forbids role %s", async (role) => {
    const { org, token, repo } = await makeOrg(role);
    sessionToken = token;
    await expect(syncNow(form(repo.id))).rejects.toThrow("NEXT_REDIRECT");
    expect(await jobsOf(org.id)).toHaveLength(0);
  });

  it("never enqueues a repository of another org", async () => {
    const a = await makeOrg("OWNER");
    const b = await makeOrg("OWNER");
    sessionToken = b.token;
    await syncNow(form(a.repo.id));
    expect(await jobsOf(a.org.id)).toHaveLength(0);
    expect(await jobsOf(b.org.id)).toHaveLength(0);
    expect(await requestRepoSync(testDb, { orgId: b.org.id, repoId: a.repo.id })).toBeNull();
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: a.repo.id } })).syncStatus).toBe("PENDING");
  });

  it("addRepository queues the first sync instead of running it inline", async () => {
    const { org, token } = await makeOrg("OWNER");
    sessionToken = token;
    const fd = new FormData();
    fd.set("projectName", "P2");
    fd.set("source", "github");
    fd.set("location", "acme/widgets");
    await expect(addRepository({}, fd)).rejects.toThrow("NEXT_REDIRECT:/projects/repos/");
    expect(await jobsOf(org.id)).toHaveLength(1);
    expect(loadSource).not.toHaveBeenCalled();
  });
});

describe("repo.sync handler", () => {
  it("runs the sync and completes the job", async () => {
    const { org, token, repo } = await makeOrg("MANAGER");
    sessionToken = token;
    await syncNow(form(repo.id));
    expect(await runJobs()).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
    const [job] = await jobsOf(org.id);
    expect(job).toMatchObject({ status: "SUCCEEDED", attempts: 1 });
    expect(job.progress).toBe("Sync finished");
    const after = await testDb.repository.findUniqueOrThrow({ where: { id: repo.id }, include: { syncRuns: true } });
    expect(after.syncStatus).toBe("HEALTHY");
    expect(after.syncRuns.map((r) => r.status)).toEqual(["SUCCESS"]);
  });

  it("fails terminally when the payload repo belongs to another org", async () => {
    const a = await makeOrg("OWNER");
    const b = await makeOrg("OWNER");
    await testDb.job.create({
      data: { orgId: b.org.id, type: REPO_SYNC_JOB, idempotencyKey: "x", payload: JSON.stringify({ repositoryId: a.repo.id }), nextAttemptAt: new Date(Date.now() - 60_000) },
    });
    expect(await runJobs()).toMatchObject({ claimed: 1, failed: 1 });
    const [job] = await jobsOf(b.org.id);
    expect(job).toMatchObject({ status: "FAILED", attempts: 1, lastError: "The job could not be completed." });
    expect(loadSource).not.toHaveBeenCalled();
    expect(await testDb.syncRun.count({ where: { repoId: a.repo.id } })).toBe(0);
  });

  it("fails terminally on an invalid payload", async () => {
    const { org } = await makeOrg("OWNER");
    await testDb.job.create({ data: { orgId: org.id, type: REPO_SYNC_JOB, idempotencyKey: "bad", payload: "{}", nextAttemptAt: new Date(Date.now() - 60_000) } });
    await runJobs();
    expect((await jobsOf(org.id))[0]).toMatchObject({ status: "FAILED", attempts: 1 });
  });

  it("retries after a failed sync and succeeds on the next attempt", async () => {
    const { org, token, repo } = await makeOrg("MANAGER");
    sessionToken = token;
    loadSource.mockRejectedValueOnce(new Error("GitHub download failed (502)"));
    await syncNow(form(repo.id));
    expect(await runJobs()).toMatchObject({ claimed: 1, failed: 1 });
    let [job] = await jobsOf(org.id);
    expect(job).toMatchObject({ status: "QUEUED", attempts: 1, lastError: "The job failed unexpectedly." });
    expect(job.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("FAILED");

    expect(await runJobs()).toMatchObject({ claimed: 1, succeeded: 1 });
    [job] = await jobsOf(org.id);
    expect(job).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("HEALTHY");
  });

  it("does not start a second sync while a recent run is RUNNING and retries later", async () => {
    const { org, repo } = await makeOrg("OWNER");
    await testDb.repository.update({ where: { id: repo.id }, data: { syncStatus: "RUNNING" } });
    await testDb.syncRun.create({ data: { repoId: repo.id } });
    await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id });
    expect(await runJobs()).toMatchObject({ claimed: 1, failed: 1 });
    expect((await jobsOf(org.id))[0].status).toBe("QUEUED");
    expect(loadSource).not.toHaveBeenCalled();
  });
});
