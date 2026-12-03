import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { failStaleSyncRuns, requestRepoSync, REPO_SYNC_JOB } from "@/lib/domain/repo-sync";
import { claimNextJob, saveJobPayload } from "@/lib/domain/jobs";
import { claimRepo } from "@/lib/analyser/pipeline";
import { registerJobHandlers, repoSyncHandler, SYNC_RUN_ERROR_TEXT } from "@/lib/jobs/handlers/repo-sync";
import { LeaseLostError, runDueJobs } from "@/lib/jobs/runner";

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
    // Not the last attempt: the import run stays open and the retry resumes it.
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("RUNNING");

    expect(await runJobs()).toMatchObject({ claimed: 1, succeeded: 1 });
    [job] = await jobsOf(org.id);
    expect(job).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
    const after = await testDb.repository.findUniqueOrThrow({ where: { id: repo.id }, include: { syncRuns: true } });
    expect(after.syncStatus).toBe("HEALTHY");
    expect(after.syncRuns.map((r) => r.status)).toEqual(["SUCCESS"]);
  });

  it("closes the run as FAILED when the last attempt fails", async () => {
    const { org, repo } = await makeOrg("OWNER");
    loadSource.mockRejectedValue(new Error("GitHub download failed (404). Check owner/name, branch and access permissions."));
    await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id });
    for (let i = 0; i < 3; i++) {
      await testDb.job.updateMany({ where: { orgId: org.id }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });
      await runJobs();
    }
    expect((await jobsOf(org.id))[0]).toMatchObject({ status: "FAILED", attempts: 3 });
    const after = await testDb.repository.findUniqueOrThrow({ where: { id: repo.id }, include: { syncRuns: true } });
    expect(after.syncStatus).toBe("FAILED");
    expect(after.syncRuns).toMatchObject([{ status: "FAILED", error: SYNC_RUN_ERROR_TEXT.download }]);
  });

  it("stores fixed text, never the exception message, when the last attempt fails, and logs only the error name", async () => {
    const { org, repo } = await makeOrg("OWNER");
    const secret = "connect ECONNREFUSED postgres://admin:hunter2@10.0.0.5:5432/prod at /var/task/src/x.ts";
    loadSource.mockRejectedValue(Object.assign(new TypeError(secret), { code: "E_SECRET" }));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id });
      for (let i = 0; i < 3; i++) {
        await testDb.job.updateMany({ where: { orgId: org.id }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });
        await runJobs();
      }
      const [run] = await testDb.syncRun.findMany({ where: { repoId: repo.id } });
      expect(run).toMatchObject({ status: "FAILED", error: SYNC_RUN_ERROR_TEXT.unknown });
      const handlerLogs = logged.mock.calls.filter((args) => args[0] === "[repo-sync] import step failed");
      expect(handlerLogs.length).toBe(3);
      for (const args of handlerLogs) expect(args).toEqual(["[repo-sync] import step failed", "TypeError (E_SECRET)"]);
    } finally {
      logged.mockRestore();
    }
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

describe("repo.sync as a resumable chunked import", () => {
  // A runner budget under the handler's 30 s step reserve leaves time for exactly one import step per claim.
  const oneStep = async () => {
    await makeDue();
    return runDueJobs({ budgetMs: 20_000, maxJobs: 1, types: [REPO_SYNC_JOB] });
  };
  const state = async (orgId: string, repoId: string) => ({
    job: (await jobsOf(orgId))[0],
    repo: await testDb.repository.findUniqueOrThrow({ where: { id: repoId }, include: { syncRuns: true, files: true } }),
  });

  it("finishes over several claims, keeping one RUNNING run and the checkpoint in the job between them", async () => {
    const { org, repo } = await makeOrg("OWNER");
    await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id });
    const phases: string[] = [];
    for (let i = 0; i < 20; i++) {
      const res = await oneStep();
      const s = await state(org.id, repo.id);
      if (s.job.status === "SUCCEEDED") break;
      expect(res).toMatchObject({ claimed: 1, continued: 1 });
      expect(s.job.status).toBe("QUEUED");
      phases.push((JSON.parse(s.job.payload) as { import: { phase: string } }).import.phase);
      expect(s.repo.syncStatus).toBe("RUNNING");
      expect(s.repo.syncRuns.map((r) => r.status)).toEqual(["RUNNING"]);
      expect(await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id })).toMatchObject({ created: false }); // a click joins the import
    }
    expect(phases).toEqual(["graph", "index", "finish"]); // checkpoint after each claim: files, graph step, index batch
    const s = await state(org.id, repo.id);
    expect(s.job).toMatchObject({ status: "SUCCEEDED", attempts: 4, maxAttempts: 3 + 3, progress: "Sync finished" });
    expect(s.repo.syncStatus).toBe("HEALTHY");
    expect(s.repo.syncRuns).toMatchObject([{ status: "SUCCESS", sha: "abc123", filesParsed: 1 }]);
    expect(s.repo.files.map((f) => f.path)).toEqual(["index.ts"]);
    expect(loadSource).toHaveBeenCalledTimes(1); // later steps read the stored contents, not a new download
  });

  it("lets only one of two concurrent jobs of a repository import it", async () => {
    const { org, repo } = await makeOrg("OWNER");
    for (const k of ["a", "b"]) {
      await testDb.job.create({ data: { orgId: org.id, type: REPO_SYNC_JOB, idempotencyKey: `${REPO_SYNC_JOB}:${repo.id}:${k}`, maxAttempts: 3, payload: JSON.stringify({ repositoryId: repo.id }), nextAttemptAt: new Date(Date.now() - 60_000) } });
    }
    await Promise.all([runJobs(), runJobs()]);
    const jobs = await jobsOf(org.id);
    expect(jobs.map((j) => j.status).sort()).toEqual(expect.arrayContaining(["SUCCEEDED"]));
    for (const j of jobs) expect(["SUCCEEDED", "QUEUED"]).toContain(j.status); // the loser was a no-op or waits to retry
    expect(jobs.filter((j) => JSON.parse(j.payload).import)).toHaveLength(1);
    const after = await testDb.repository.findUniqueOrThrow({ where: { id: repo.id }, include: { syncRuns: true, files: true } });
    expect(after.syncRuns.map((r) => r.status)).toEqual(["SUCCESS"]);
    expect(after.files).toHaveLength(1);
  });

  it("writes nothing from a stale execution after its job was taken over", async () => {
    const { org, repo } = await makeOrg("OWNER");
    await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id });
    await oneStep(); // the import is open and checkpointed
    await makeDue();
    const stale = (await claimNextJob(testDb, { owner: "stale-runner", leaseMs: 1, types: [REPO_SYNC_JOB] }))!;
    await new Promise((r) => setTimeout(r, 20)); // its lease expires; the next runner takes the job over
    expect(await oneStep()).toMatchObject({ claimed: 1, continued: 1 }); // the new owner moves the import on
    const before = await state(org.id, repo.id);
    expect(before.repo.syncRuns.map((r) => r.status)).toEqual(["RUNNING"]);

    const ctx = {
      heartbeat: async () => {},
      deadline: Date.now() + 60_000,
      checkpoint: async (tx: Parameters<typeof saveJobPayload>[0], payload: unknown) => {
        if (!(await saveJobPayload(tx, { id: stale.id, owner: "stale-runner", attempts: stale.attempts, payload }))) throw new LeaseLostError();
      },
    };
    await expect(repoSyncHandler(stale, ctx)).rejects.toBeInstanceOf(LeaseLostError);
    const after = await state(org.id, repo.id);
    expect(after.job).toEqual(before.job);
    expect(after.repo).toEqual(before.repo);
  });

  it("keeps an import a live job owns out of stale-run recovery and the incremental sync lock", async () => {
    const { org, repo } = await makeOrg("OWNER");
    await requestRepoSync(testDb, { orgId: org.id, repoId: repo.id });
    await oneStep();
    const old = new Date(Date.now() - 3600_000);
    const owned = (await testDb.syncRun.findFirstOrThrow({ where: { repoId: repo.id } })).id;
    await testDb.syncRun.update({ where: { id: owned }, data: { startedAt: old } });
    const other = await makeOrg("OWNER");
    await testDb.repository.update({ where: { id: other.repo.id }, data: { syncStatus: "RUNNING" } });
    const orphan = await testDb.syncRun.create({ data: { repoId: other.repo.id, startedAt: old } });

    expect(await claimRepo(repo.id)).toBe(false);
    await failStaleSyncRuns(testDb, new Date(Date.now() - 30 * 60_000));
    expect((await testDb.syncRun.findUniqueOrThrow({ where: { id: owned } })).status).toBe("RUNNING");
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("RUNNING");
    expect((await testDb.syncRun.findUniqueOrThrow({ where: { id: orphan.id } })).status).toBe("FAILED");
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: other.repo.id } })).syncStatus).toBe("FAILED");
  });
});
