import { afterEach, describe, expect, it } from "vitest";
import { testDb } from "tests/setup";
import {
  backoffSeconds, claimNextJob, completeJob, enqueueJob, failJob, heartbeatJob, listJobs, redactSecrets, rescheduleJob, retryFailedJob, saveJobPayload,
} from "@/lib/domain/jobs";

const orgIds: string[] = [];
const T0 = new Date("2030-01-01T00:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Jobs ${tag}`, slug: `jobs-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } });
  orgIds.push(org.id);
  return org;
}

// Claims are cross-org, so isolate each test with a unique job type.
const uniqueType = () => `test.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } }); // jobs cascade
});

describe("enqueueJob", () => {
  it("persists a QUEUED job and returns the existing one for a duplicate key", async () => {
    const org = await makeOrg("enq");
    const type = uniqueType();
    const first = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "k1", payload: { a: 1 }, payloadVersion: 2 });
    expect(first.created).toBe(true);
    expect(first.job).toMatchObject({ status: "QUEUED", attempts: 0, payloadVersion: 2, payload: '{"a":1}' });

    const dup = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "k1", payload: { a: 999 } });
    expect(dup.created).toBe(false);
    expect(dup.job.id).toBe(first.job.id);
    expect(dup.job.payload).toBe('{"a":1}');
    expect(await testDb.job.count({ where: { orgId: org.id } })).toBe(1);
  });

  it("creates exactly one job under concurrent duplicate enqueues", async () => {
    const org = await makeOrg("enqc");
    const type = uniqueType();
    const results = await Promise.all(Array.from({ length: 8 }, () => enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "same" })));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.job.id)).size).toBe(1);
  });

  it("allows the same key in different orgs and rejects invalid input", async () => {
    const [a, b] = [await makeOrg("a"), await makeOrg("b")];
    const type = uniqueType();
    const ja = await enqueueJob(testDb, { orgId: a.id, type, idempotencyKey: "k" });
    const jb = await enqueueJob(testDb, { orgId: b.id, type, idempotencyKey: "k" });
    expect(jb.created).toBe(true);
    expect(jb.job.id).not.toBe(ja.job.id);
    await expect(enqueueJob(testDb, { orgId: a.id, type: "", idempotencyKey: "x" })).rejects.toThrow();
    await expect(enqueueJob(testDb, { orgId: a.id, type, idempotencyKey: "x", maxAttempts: 0 })).rejects.toThrow();
    await expect(enqueueJob(testDb, { orgId: a.id, type, idempotencyKey: "big", payload: "x".repeat(70_000) })).rejects.toThrow(/64 KB/);
    await expect(enqueueJob(testDb, { orgId: "missing-org", type, idempotencyKey: "x" })).rejects.toThrow();
  });
});

describe("claimNextJob", () => {
  it("lets exactly one of many concurrent claimers win a single job", async () => {
    const org = await makeOrg("claim");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "one", runAt: T0 });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => claimNextJob(testDb, { owner: `w${i}`, types: [type], now: at(1) })));
    const winners = results.filter((r) => r !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({ id: job.id, status: "RUNNING", attempts: 1 });
    const row = await testDb.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row).toMatchObject({ status: "RUNNING", attempts: 1, leaseOwner: winners[0]!.leaseOwner });
  });

  it("hands distinct jobs to concurrent claimers and skips jobs that are not yet due", async () => {
    const org = await makeOrg("multi");
    const type = uniqueType();
    for (const k of ["a", "b", "c"]) await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: k, runAt: T0 });
    await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "later", runAt: at(60_000) });
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => claimNextJob(testDb, { owner: `w${i}`, types: [type], now: at(1) })));
    const claimed = results.filter((r) => r !== null);
    expect(claimed).toHaveLength(3);
    expect(new Set(claimed.map((c) => c!.id)).size).toBe(3);
    expect(await claimNextJob(testDb, { owner: "w", types: [type], now: at(1) })).toBeNull();
  });

  it("takes over a job whose lease expired, and fences the previous owner", async () => {
    const org = await makeOrg("take");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "t", runAt: T0 });
    const first = await claimNextJob(testDb, { owner: "w1", leaseMs: 1000, types: [type], now: at(1) });
    expect(first?.leaseOwner).toBe("w1");
    expect(await claimNextJob(testDb, { owner: "w2", types: [type], now: at(500) })).toBeNull(); // lease still valid

    const second = await claimNextJob(testDb, { owner: "w2", leaseMs: 1000, types: [type], now: at(5000) });
    expect(second).toMatchObject({ id: job.id, leaseOwner: "w2", attempts: 2 });

    expect(await heartbeatJob(testDb, { id: job.id, owner: "w1", attempts: 1, now: at(5001) })).toBeNull();
    expect(await completeJob(testDb, { id: job.id, owner: "w1", attempts: 1, now: at(5001) })).toBeNull();
    expect(await failJob(testDb, { id: job.id, owner: "w1", attempts: 1, userMessage: "stale", now: at(5001) })).toBeNull();
    expect((await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).leaseOwner).toBe("w2");
  });

  it("fails an expired job that has no attempts left instead of retrying it forever", async () => {
    const org = await makeOrg("exh");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "e", maxAttempts: 1, runAt: T0 });
    await claimNextJob(testDb, { owner: "w1", leaseMs: 1000, types: [type], now: at(1) });
    expect(await claimNextJob(testDb, { owner: "w2", types: [type], now: at(5000) })).toBeNull();
    expect(await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "FAILED", leaseOwner: null });
  });
});

describe("heartbeat, complete, fail", () => {
  it("heartbeat extends the lease and records progress; complete is terminal", async () => {
    const org = await makeOrg("hb");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "h", runAt: T0 });
    await claimNextJob(testDb, { owner: "w1", leaseMs: 1000, types: [type], now: at(1) });
    const beat = await heartbeatJob(testDb, { id: job.id, owner: "w1", attempts: 1, leaseMs: 60_000, progress: "50%", now: at(900) });
    expect(beat?.progress).toBe("50%");
    expect(beat?.leaseExpiresAt?.getTime()).toBe(at(60_900).getTime());
    expect(await claimNextJob(testDb, { owner: "w2", types: [type], now: at(5000) })).toBeNull(); // extended lease holds

    const done = await completeJob(testDb, { id: job.id, owner: "w1", attempts: 1, now: at(6000) });
    expect(done).toMatchObject({ status: "SUCCEEDED", leaseOwner: null });
    expect(await claimNextJob(testDb, { owner: "w2", types: [type], now: at(10_000_000) })).toBeNull();
    expect(await completeJob(testDb, { id: job.id, owner: "w1", attempts: 1 })).toBeNull();
  });

  it("retries with backoff until the limit, then stays FAILED and inspectable; operator retry re-queues", async () => {
    const org = await makeOrg("retry");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "r", maxAttempts: 3, runAt: T0 });
    let now = 1;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const claimed = await claimNextJob(testDb, { owner: "w", types: [type], now: at(now) });
      expect(claimed?.attempts).toBe(attempt);
      const failed = await failJob(testDb, { id: job.id, owner: "w", attempts: attempt, userMessage: `try ${attempt} failed`, now: at(now) });
      if (attempt < 3) {
        expect(failed?.status).toBe("QUEUED");
        expect(failed?.nextAttemptAt.getTime()).toBe(at(now + backoffSeconds(attempt) * 1000).getTime());
        expect(await claimNextJob(testDb, { owner: "w", types: [type], now: at(now + 1000) })).toBeNull(); // backing off
        now += backoffSeconds(attempt) * 1000;
      } else {
        expect(failed).toMatchObject({ status: "FAILED", lastError: "try 3 failed", attempts: 3 });
        expect(failed?.finishedAt).not.toBeNull();
      }
    }
    expect(await claimNextJob(testDb, { owner: "w", types: [type], now: at(now + 10_000_000) })).toBeNull();
    expect(await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "FAILED", lastError: "try 3 failed" });

    const requeued = await retryFailedJob(testDb, { orgId: org.id, id: job.id, now: at(now) });
    expect(requeued).toMatchObject({ status: "QUEUED", attempts: 3, maxAttempts: 8, finishedAt: null });
    expect((await claimNextJob(testDb, { owner: "w", types: [type], now: at(now + 1) }))?.attempts).toBe(4);
  });

  it("fails immediately when not retryable and truncates long user messages", async () => {
    const org = await makeOrg("nr");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "n", runAt: T0 });
    await claimNextJob(testDb, { owner: "w", types: [type], now: at(1) });
    const failed = await failJob(testDb, { id: job.id, owner: "w", attempts: 1, userMessage: "x".repeat(2000), retryable: false, now: at(2) });
    expect(failed?.status).toBe("FAILED");
    expect(failed?.lastError).toHaveLength(500);
  });

  it("rejects a stale execution when the SAME owner string reclaims after lease expiry", async () => {
    const org = await makeOrg("same");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "s", runAt: T0 });
    const first = await claimNextJob(testDb, { owner: "runner", leaseMs: 1000, types: [type], now: at(1) });
    const second = await claimNextJob(testDb, { owner: "runner", leaseMs: 60_000, types: [type], now: at(5000) });
    expect([first?.attempts, second?.attempts]).toEqual([1, 2]);

    expect(await heartbeatJob(testDb, { id: job.id, owner: "runner", attempts: 1, progress: "stale", now: at(5001) })).toBeNull();
    expect(await failJob(testDb, { id: job.id, owner: "runner", attempts: 1, userMessage: "stale", now: at(5001) })).toBeNull();
    expect(await completeJob(testDb, { id: job.id, owner: "runner", attempts: 1, now: at(5001) })).toBeNull();
    expect(await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "RUNNING", attempts: 2, progress: "", lastError: null });

    expect(await completeJob(testDb, { id: job.id, owner: "runner", attempts: 2, now: at(5002) })).toMatchObject({ status: "SUCCEEDED" });
  });

  it("saveJobPayload and rescheduleJob are fenced; a reschedule keeps the payload and adds one attempt", async () => {
    const org = await makeOrg("cont");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "c", runAt: T0, maxAttempts: 2 });
    await claimNextJob(testDb, { owner: "runner", types: [type], now: at(1) });
    expect(await saveJobPayload(testDb, { id: job.id, owner: "runner", attempts: 2, payload: { cursor: "x" } })).toBe(false);
    expect(await saveJobPayload(testDb, { id: job.id, owner: "other", attempts: 1, payload: { cursor: "x" } })).toBe(false);
    await expect(saveJobPayload(testDb, { id: job.id, owner: "runner", attempts: 1, payload: { big: "x".repeat(70_000) } })).rejects.toThrow("64 KB");
    expect(await saveJobPayload(testDb, { id: job.id, owner: "runner", attempts: 1, payload: { cursor: "a/b.ts" } })).toBe(true);
    expect(await rescheduleJob(testDb, { id: job.id, owner: "other", attempts: 1, now: at(2) })).toBeNull();
    expect(await rescheduleJob(testDb, { id: job.id, owner: "runner", attempts: 1, now: at(2) })).toMatchObject({
      status: "QUEUED", attempts: 1, maxAttempts: 3, leaseOwner: null, payload: '{"cursor":"a/b.ts"}', nextAttemptAt: at(2),
    });
    expect(await saveJobPayload(testDb, { id: job.id, owner: "runner", attempts: 1, payload: {} })).toBe(false); // QUEUED now
  });

  it("validates id, owner and attempts arguments", async () => {
    await expect(heartbeatJob(testDb, { id: "", owner: "w", attempts: 1 })).rejects.toThrow();
    await expect(completeJob(testDb, { id: "x", owner: "", attempts: 1 })).rejects.toThrow();
    await expect(failJob(testDb, { id: "x", owner: "w", attempts: 0, userMessage: "m" })).rejects.toThrow();
    await expect(failJob(testDb, { id: "x", owner: "w", attempts: 1.5, userMessage: "m" })).rejects.toThrow();
    await expect(claimNextJob(testDb, { owner: "" })).rejects.toThrow();
  });

  it("redacts token-like strings from lastError and progress before storing", async () => {
    const org = await makeOrg("redact");
    const type = uniqueType();
    const { job } = await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: "r", runAt: T0 });
    await claimNextJob(testDb, { owner: "w", types: [type], now: at(1) });
    const beat = await heartbeatJob(testDb, { id: job.id, owner: "w", attempts: 1, progress: "cloning with ghp_abcDEF123456 now", now: at(2) });
    expect(beat?.progress).toBe("cloning with [redacted] now");
    const failed = await failJob(testDb, { id: job.id, owner: "w", attempts: 1, userMessage: "401 Bearer abc.def-123 and sk-proj_abc123 and github_pat_11AA_bb", now: at(3) });
    expect(failed?.lastError).toBe("401 [redacted] and [redacted] and [redacted]");
    expect((await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).lastError).not.toMatch(/ghp_|sk-|Bearer|github_pat_/);
  });

  it("redactSecrets leaves ordinary text alone", () => {
    expect(redactSecrets("Repository import failed. Try again.")).toBe("Repository import failed. Try again.");
    expect(redactSecrets("task-list sk")).toBe("task-list sk");
  });
  it("backoffSeconds doubles and is capped", () => {
    expect([1, 2, 3].map(backoffSeconds)).toEqual([30, 60, 120]);
    expect(backoffSeconds(50)).toBe(3600);
  });
});

describe("tenant isolation", () => {
  it("scopes list and operator retry to the org", async () => {
    const [a, b] = [await makeOrg("isoA"), await makeOrg("isoB")];
    const type = uniqueType();
    const { job: ja } = await enqueueJob(testDb, { orgId: a.id, type, idempotencyKey: "1", maxAttempts: 1, runAt: T0 });
    await enqueueJob(testDb, { orgId: b.id, type, idempotencyKey: "1", runAt: T0 });
    // Only A's job is failed, so claim it before B's job exists as due work for this type.
    await testDb.job.updateMany({ where: { orgId: b.id, type }, data: { nextAttemptAt: at(1_000_000) } });
    await claimNextJob(testDb, { owner: "w", types: [type], now: at(1) });
    await failJob(testDb, { id: ja.id, owner: "w", attempts: 1, userMessage: "boom", now: at(2) });

    expect(await retryFailedJob(testDb, { orgId: b.id, id: ja.id })).toBeNull(); // cross-org denied
    expect((await testDb.job.findUniqueOrThrow({ where: { id: ja.id } })).status).toBe("FAILED");
    const listA = await listJobs(testDb, { orgId: a.id, type });
    const listB = await listJobs(testDb, { orgId: b.id, type });
    expect(listA.items).toHaveLength(1);
    expect(listB.items).toHaveLength(1);
    expect(listA.items[0].id).not.toBe(listB.items[0].id);
    expect(listA.items[0]).not.toHaveProperty("payload");
    expect(await listJobs(testDb, { orgId: a.id, type, status: "FAILED" })).toMatchObject({ items: [{ id: ja.id, lastError: "boom" }] });
    expect((await listJobs(testDb, { orgId: b.id, type, status: "FAILED" })).items).toHaveLength(0);
  });

  it("paginates with a cursor", async () => {
    const org = await makeOrg("page");
    const type = uniqueType();
    for (const k of ["1", "2", "3"]) await enqueueJob(testDb, { orgId: org.id, type, idempotencyKey: k });
    const p1 = await listJobs(testDb, { orgId: org.id, type, limit: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = await listJobs(testDb, { orgId: org.id, type, limit: 2, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
  });
});
