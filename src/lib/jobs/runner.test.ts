import { afterEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import * as jobsDomain from "@/lib/domain/jobs";
import { claimNextJob, enqueueJob } from "@/lib/domain/jobs";
import { JOB_FAILURE_MESSAGES, PermanentJobError, registerJobHandler, runDueJobs } from "@/lib/jobs/runner";

const orgIds: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uniqueType = () => `runner.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Runner", slug: `runner-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } });
  orgIds.push(org.id);
  return org;
}
async function enqueue(orgId: string, type: string, key: string, maxAttempts = 3) {
  return (await enqueueJob(testDb, { orgId, type, idempotencyKey: key, maxAttempts })).job;
}
const reload = (id: string) => testDb.job.findUniqueOrThrow({ where: { id } });
// Claims are cross-org, so every run is restricted to the test's own type.
const run = (type: string, extra: { maxJobs?: number; budgetMs?: number } = {}) =>
  runDueJobs({ budgetMs: 60_000, maxJobs: 50, types: [type], ...extra });

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } }); // jobs cascade
});

describe("runDueJobs", () => {
  it("claims, runs the handler with the job, and persists SUCCEEDED", async () => {
    const org = await makeOrg();
    const type = uniqueType();
    const job = await enqueue(org.id, type, "k1");
    const seen: string[] = [];
    registerJobHandler(type, async (j, ctx) => {
      seen.push(j.id);
      await ctx.heartbeat("halfway");
      expect((await reload(j.id)).progress).toBe("halfway");
    });
    const summary = await run(type);
    expect(summary).toMatchObject({ claimed: 1, succeeded: 1, failed: 0, stopped: "idle" });
    expect(seen).toEqual([job.id]);
    expect(await reload(job.id)).toMatchObject({ status: "SUCCEEDED", attempts: 1, leaseOwner: null, progress: "halfway" });
  });

  it("retries a throwing handler with backoff, then fails terminally with a fixed message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const org = await makeOrg();
    const type = uniqueType();
    const job = await enqueue(org.id, type, "k1", 2);
    const leak = "password=hunter2 postgres://u:pw@host/db ghp_abcdef123456";
    registerJobHandler(type, async () => {
      throw new Error(leak);
    });

    expect(await run(type)).toMatchObject({ claimed: 1, failed: 1 });
    const first = await reload(job.id);
    expect(first.status).toBe("QUEUED");
    expect(first.lastError).toBe(JOB_FAILURE_MESSAGES.unexpected);
    expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(await run(type)).toMatchObject({ claimed: 0 }); // not due yet

    await testDb.job.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    expect(await run(type)).toMatchObject({ claimed: 1 });
    const last = await reload(job.id);
    expect(last).toMatchObject({ status: "FAILED", attempts: 2 });
    // claimNextJob's exhausted-job sweep is global, so a concurrently running jobs.test.ts (claims at a 2030 clock)
    // can mark this at-limit job FAILED first with its own fixed text. Either way the text is fixed and safe.
    expect([JOB_FAILURE_MESSAGES.unexpected, "The job stopped responding and ran out of retries."]).toContain(last.lastError);
    expect(JSON.stringify(last)).not.toContain("hunter2");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("hunter2");
  });

  it("fails a PermanentJobError terminally on the first attempt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const org = await makeOrg();
    const type = uniqueType();
    const job = await enqueue(org.id, type, "k1", 5);
    registerJobHandler(type, async () => {
      throw new PermanentJobError("secret detail");
    });
    await run(type);
    expect(await reload(job.id)).toMatchObject({ status: "FAILED", attempts: 1, lastError: JOB_FAILURE_MESSAGES.permanent });
  });

  it("never claims a job whose type has no handler: it stays QUEUED untouched", async () => {
    const org = await makeOrg();
    const type = uniqueType();
    const job = await enqueue(org.id, type, "k1", 5);
    const before = await reload(job.id);
    expect(await run(type)).toMatchObject({ claimed: 0, succeeded: 0, failed: 0, stopped: "idle" });
    expect(await reload(job.id)).toEqual(before);
  });

  it("claims only registered types when types is omitted, and claims nothing when none are registered", async () => {
    const org = await makeOrg();
    const known = uniqueType();
    const unknown = uniqueType();
    const knownJob = await enqueue(org.id, known, "k1");
    const unknownJob = await enqueue(org.id, unknown, "k2");
    registerJobHandler(known, async () => {});
    // Other test files may hold due jobs of other types; this file only asserts on its own rows.
    const summary = await runDueJobs({ budgetMs: 60_000, maxJobs: 50 });
    expect(summary.failed).toBe(0);
    expect(await reload(knownJob.id)).toMatchObject({ status: "SUCCEEDED" });
    expect(await reload(unknownJob.id)).toMatchObject({ status: "QUEUED", attempts: 0, lastError: null });
  });

  it("returns an empty summary and touches nothing for an empty registry", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/jobs/runner");
    const org = await makeOrg();
    const job = await enqueue(org.id, uniqueType(), "k1");
    expect(await fresh.runDueJobs({ budgetMs: 60_000, maxJobs: 50 })).toEqual({ claimed: 0, succeeded: 0, failed: 0, leaseLost: 0, stopped: "idle" });
    expect(await reload(job.id)).toMatchObject({ status: "QUEUED", attempts: 0 });
  });

  it("returns the partial summary when recording a result fails, leaving the job RUNNING", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const org = await makeOrg();
    const type = uniqueType();
    const first = await enqueue(org.id, type, "k1");
    registerJobHandler(type, async () => {});
    const spy = vi.spyOn(jobsDomain, "completeJob").mockRejectedValueOnce(Object.assign(new Error("db down postgres://u:pw@h/d"), { name: "PrismaClientKnownRequestError" }));
    const summary = await run(type);
    expect(summary).toMatchObject({ claimed: 1, succeeded: 0, failed: 1 });
    expect(await reload(first.id)).toMatchObject({ status: "RUNNING", attempts: 1 });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("postgres://");
    spy.mockRestore();
  });

  it("takes over a job whose lease expired mid-run (crashed runner) and completes it", async () => {
    const org = await makeOrg();
    const type = uniqueType();
    const job = await enqueue(org.id, type, "k1");
    const crashed = await claimNextJob(testDb, { owner: "crashed-runner", leaseMs: 1, types: [type] });
    expect(crashed?.attempts).toBe(1);
    await sleep(25);
    registerJobHandler(type, async () => {});
    expect(await run(type)).toMatchObject({ claimed: 1, succeeded: 1 });
    expect(await reload(job.id)).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
  });

  it("writes nothing when the lease is lost during a run", async () => {
    const org = await makeOrg();
    const type = uniqueType();
    const job = await enqueue(org.id, type, "k1");
    registerJobHandler(type, async (j) => {
      // Another runner takes the job over while this handler is still running.
      await testDb.job.update({ where: { id: j.id }, data: { leaseOwner: "other-runner", attempts: { increment: 1 } } });
    });
    expect(await run(type)).toMatchObject({ claimed: 1, succeeded: 0, leaseLost: 1 });
    expect(await reload(job.id)).toMatchObject({ status: "RUNNING", leaseOwner: "other-runner" });
  });

  it("stops starting jobs once the budget is nearly spent and honours maxJobs", async () => {
    const org = await makeOrg();
    const type = uniqueType();
    const ids = await Promise.all([1, 2, 3].map((n) => enqueue(org.id, type, `k${n}`)));
    registerJobHandler(type, async () => {
      await sleep(900);
    });
    const summary = await run(type, { budgetMs: 1000 }); // reserve 200ms: second job must not start
    expect(summary).toMatchObject({ claimed: 1, succeeded: 1, stopped: "budget" });
    expect(await testDb.job.count({ where: { id: { in: ids.map((j) => j.id) }, status: "QUEUED" } })).toBe(2);

    expect(await run(type, { maxJobs: 1 })).toMatchObject({ claimed: 1, stopped: "maxJobs" });
    expect(await testDb.job.count({ where: { id: { in: ids.map((j) => j.id) }, status: "SUCCEEDED" } })).toBe(2);
  });

  it("never runs the same job twice under two concurrent runners", async () => {
    const org = await makeOrg();
    const type = uniqueType();
    const jobs = await Promise.all(Array.from({ length: 8 }, (_, n) => enqueue(org.id, type, `k${n}`)));
    const runs: string[] = [];
    registerJobHandler(type, async (j) => {
      runs.push(j.id);
      await sleep(30);
    });
    const [a, b] = await Promise.all([run(type), run(type)]);
    expect(a.claimed + b.claimed).toBe(8);
    expect(a.succeeded + b.succeeded).toBe(8);
    expect([...runs].sort()).toEqual(jobs.map((j) => j.id).sort());
    expect(await testDb.job.count({ where: { orgId: org.id, status: "SUCCEEDED", attempts: 1 } })).toBe(8);
  });
});
