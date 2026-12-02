import { afterEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import * as jobsDomain from "@/lib/domain/jobs";
import { claimNextJob, enqueueJob } from "@/lib/domain/jobs";
import { CONTINUE_JOB, JOB_FAILURE_MESSAGES, MAX_JOB_CLAIMS, PermanentJobError, registerJobHandler, runDueJobs } from "@/lib/jobs/runner";

const orgIds: string[] = [];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const rand = () => `${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
const reload = (id: string) => testDb.job.findUniqueOrThrow({ where: { id } });
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
const logged = () => JSON.stringify(vi.mocked(console.error).mock.calls);

// Claims are cross-org, so each test owns a unique job type and restricts its runs to it. Jobs are enqueued with runAt in
// the past: nextAttemptAt otherwise defaults to the DATABASE clock, which in Docker runs a few ms ahead of the host
// clock that claimNextJob compares against, so a just-enqueued job would randomly not be due yet.
const DUE = () => new Date(Date.now() - 60_000);
async function setup(count = 1, maxAttempts = 3) {
  const org = await testDb.organisation.create({ data: { name: "Runner", slug: `runner-${rand()}` } });
  orgIds.push(org.id);
  const type = `runner.${rand()}`;
  const jobs = await Promise.all(Array.from({ length: count }, async (_, n) => (await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: `k${n}`, maxAttempts, runAt: DUE() })).job));
  return { org, type, jobs, job: jobs[0] };
}
const run = (type: string, extra: { maxJobs?: number; budgetMs?: number } = {}) =>
  runDueJobs({ budgetMs: 60_000, maxJobs: 50, types: [type], ...extra });

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } }); // jobs cascade
});

describe("runDueJobs", () => {
  it("claims, runs the handler with the job, and persists SUCCEEDED", async () => {
    const { type, job } = await setup();
    const seen: string[] = [];
    registerJobHandler(type, async (j, ctx) => {
      seen.push(j.id);
      await ctx.heartbeat("halfway");
      expect((await reload(j.id)).progress).toBe("halfway");
    });
    expect(await run(type)).toMatchObject({ claimed: 1, succeeded: 1, failed: 0, stopped: "idle" });
    expect(seen).toEqual([job.id]);
    expect(await reload(job.id)).toMatchObject({ status: "SUCCEEDED", attempts: 1, leaseOwner: null, progress: "halfway" });
  });

  it("retries a throwing handler with backoff, then fails terminally with a fixed message", async () => {
    quiet();
    const { type, job } = await setup(1, 2);
    registerJobHandler(type, async () => Promise.reject(new Error("password=hunter2 postgres://u:pw@host/db ghp_abcdef123456")));
    expect(await run(type)).toMatchObject({ claimed: 1, failed: 1 });
    const first = await reload(job.id);
    expect(first).toMatchObject({ status: "QUEUED", lastError: JOB_FAILURE_MESSAGES.unexpected });
    expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(await run(type)).toMatchObject({ claimed: 0 }); // not due yet
    await testDb.job.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    expect(await run(type)).toMatchObject({ claimed: 1 });
    const last = await reload(job.id);
    expect(last).toMatchObject({ status: "FAILED", attempts: 2 });
    // claimNextJob's exhausted-job sweep is global, so a concurrent jobs.test.ts may mark this job FAILED first with its own fixed text.
    expect([JOB_FAILURE_MESSAGES.unexpected, "The job stopped responding and ran out of retries."]).toContain(last.lastError);
    expect(JSON.stringify(last) + logged()).not.toContain("hunter2");
  });

  it("fails a PermanentJobError terminally on the first attempt", async () => {
    quiet();
    const { type, job } = await setup(1, 5);
    registerJobHandler(type, async () => Promise.reject(new PermanentJobError("secret detail")));
    await run(type);
    expect(await reload(job.id)).toMatchObject({ status: "FAILED", attempts: 1, lastError: JOB_FAILURE_MESSAGES.permanent });
  });

  it("never claims a type without a handler (it stays QUEUED untouched); with types omitted only registered types run", async () => {
    const known = await setup();
    const unknown = await setup();
    registerJobHandler(known.type, async () => {});
    const before = await reload(unknown.job.id);
    expect(await run(unknown.type)).toMatchObject({ claimed: 0, succeeded: 0, failed: 0, stopped: "idle" });
    // Other test files may hold due jobs of other types; this file only asserts on its own rows.
    expect((await runDueJobs({ budgetMs: 60_000, maxJobs: 50 })).failed).toBe(0);
    expect(await reload(known.job.id)).toMatchObject({ status: "SUCCEEDED" });
    expect(await reload(unknown.job.id)).toEqual(before);
  });

  it("returns an empty summary and touches nothing for an empty registry", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/jobs/runner");
    const { job } = await setup();
    expect(await fresh.runDueJobs({ budgetMs: 60_000, maxJobs: 50 })).toEqual({ claimed: 0, succeeded: 0, continued: 0, failed: 0, leaseLost: 0, stopped: "idle" });
    expect(await reload(job.id)).toMatchObject({ status: "QUEUED", attempts: 0 });
  });

  it("returns the partial summary when recording a result fails, leaving the job RUNNING", async () => {
    quiet();
    const { type, job } = await setup();
    registerJobHandler(type, async () => {});
    vi.spyOn(jobsDomain, "completeJob").mockRejectedValueOnce(Object.assign(new Error("db down postgres://u:pw@h/d"), { name: "PrismaClientKnownRequestError" }));
    expect(await run(type)).toMatchObject({ claimed: 1, succeeded: 0, failed: 1 });
    expect(await reload(job.id)).toMatchObject({ status: "RUNNING", attempts: 1 });
    expect(logged()).not.toContain("postgres://");
  });

  it("takes over a job whose lease expired mid-run (crashed runner) and completes it", async () => {
    const { type, job } = await setup();
    expect((await claimNextJob(testDb, { owner: "crashed-runner", leaseMs: 1, types: [type] }))?.attempts).toBe(1);
    await sleep(25);
    registerJobHandler(type, async () => {});
    expect(await run(type)).toMatchObject({ claimed: 1, succeeded: 1 });
    expect(await reload(job.id)).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
  });

  it("writes nothing when the lease is lost during a run", async () => {
    const { type, job } = await setup();
    registerJobHandler(type, async (j) => {
      // Another runner takes the job over while this handler is still running.
      await testDb.job.update({ where: { id: j.id }, data: { leaseOwner: "other-runner", attempts: { increment: 1 } } });
    });
    expect(await run(type)).toMatchObject({ claimed: 1, succeeded: 0, leaseLost: 1 });
    expect(await reload(job.id)).toMatchObject({ status: "RUNNING", leaseOwner: "other-runner" });
  });

  it("stops starting jobs once the budget is nearly spent and honours maxJobs", async () => {
    const { type, jobs } = await setup(3);
    const where = (status: string) => ({ id: { in: jobs.map((j) => j.id) }, status });
    registerJobHandler(type, () => sleep(900));
    expect(await run(type, { budgetMs: 1000 })).toMatchObject({ claimed: 1, succeeded: 1, stopped: "budget" }); // reserve 200ms
    expect(await testDb.job.count({ where: where("QUEUED") })).toBe(2);
    expect(await run(type, { maxJobs: 1 })).toMatchObject({ claimed: 1, stopped: "maxJobs" });
    expect(await testDb.job.count({ where: where("SUCCEEDED") })).toBe(2);
  });

  it("never runs the same job twice under two concurrent runners", async () => {
    const { org, type, jobs } = await setup(8);
    const runs: string[] = [];
    registerJobHandler(type, async (j) => {
      runs.push(j.id);
      await sleep(30);
    });
    const [a, b] = await Promise.all([run(type), run(type)]);
    expect([a.claimed + b.claimed, a.succeeded + b.succeeded]).toEqual([8, 8]);
    expect([...runs].sort()).toEqual(jobs.map((j) => j.id).sort());
    expect(await testDb.job.count({ where: { orgId: org.id, status: "SUCCEEDED", attempts: 1 } })).toBe(8);
  });
});

describe("continuations and checkpoints", () => {
  it("re-queues a CONTINUE_JOB result with its checkpoint, without using up retries, until the handler finishes", async () => {
    const { type, job } = await setup(1, 3);
    const steps: number[] = [];
    registerJobHandler(type, async (j, ctx) => {
      const step = ((JSON.parse(j.payload) as { step?: number }).step ?? 0) + 1;
      steps.push(step);
      await testDb.$transaction((tx) => ctx.checkpoint(tx, { step }));
      return step < 3 ? CONTINUE_JOB : undefined;
    });
    // Due again immediately, so the same invocation claims it again while budget remains.
    expect(await run(type)).toMatchObject({ claimed: 3, continued: 2, succeeded: 1, failed: 0 });
    expect(steps).toEqual([1, 2, 3]);
    expect(await reload(job.id)).toMatchObject({ status: "SUCCEEDED", attempts: 3, maxAttempts: 5, payload: '{"step":3}' });
  });

  it("passes the runner's deadline to the handler", async () => {
    const { type } = await setup();
    let deadline = 0;
    registerJobHandler(type, async (_j, ctx) => {
      deadline = ctx.deadline;
    });
    const before = Date.now();
    await run(type, { budgetMs: 45_000 });
    expect(deadline).toBeGreaterThanOrEqual(before + 45_000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 45_000);
  });

  it("rolls back the work of a checkpoint whose lease was lost and writes no result", async () => {
    quiet();
    const { org, type, job } = await setup();
    registerJobHandler(type, async (j, ctx) => {
      await testDb.job.update({ where: { id: j.id }, data: { attempts: { increment: 1 } } }); // taken over by another runner
      await testDb.$transaction(async (tx) => {
        await tx.organisation.update({ where: { id: org.id }, data: { name: "written by a stale runner" } });
        await ctx.checkpoint(tx, { step: 1 });
      });
    });
    expect(await run(type)).toMatchObject({ claimed: 1, leaseLost: 1, succeeded: 0, failed: 0 });
    expect((await testDb.organisation.findUniqueOrThrow({ where: { id: org.id } })).name).toBe("Runner");
    expect(await reload(job.id)).toMatchObject({ status: "RUNNING", payload: "{}" });
  });

  it("fails a job terminally once it has been claimed MAX_JOB_CLAIMS times", async () => {
    quiet();
    const { type, job } = await setup();
    await testDb.job.update({ where: { id: job.id }, data: { attempts: MAX_JOB_CLAIMS - 1, maxAttempts: MAX_JOB_CLAIMS + 5 } });
    registerJobHandler(type, async () => CONTINUE_JOB);
    expect(await run(type)).toMatchObject({ claimed: 1, failed: 1, continued: 0 });
    expect(await reload(job.id)).toMatchObject({ status: "FAILED", attempts: MAX_JOB_CLAIMS, lastError: JOB_FAILURE_MESSAGES.tooLong });
  });
});
