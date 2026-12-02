import { Prisma, type Job } from "@prisma/client";
import { z } from "zod";
import type { DbClient } from "@/lib/db";

// Durable, tenant-scoped job persistence. Persistence and claim rules only: there is no runner here.
// Lifecycle: QUEUED -> RUNNING (leased) -> SUCCEEDED | back to QUEUED (retry with backoff) | FAILED.
// SUCCEEDED and FAILED are terminal and stay in the table so they can be inspected. FAILED can be
// re-queued by an operator with retryFailedJob. Callers do their own role checks; every function here
// that takes an orgId only ever touches that org's rows. claimNextJob is runner-level and crosses orgs.
//
// Trust boundary: claimNextJob, heartbeatJob, completeJob and failJob are runner-only. Never call them
// with ids, owners or attempt numbers taken from a client request; they must come from the job a runner
// just claimed. The payload holds ids and references (for example a repository id), never credentials:
// the runner resolves secrets itself at execution time. lastError and progress are shown to users, so
// callers pass fixed, user-safe text and never err.message. As a backstop they are truncated and
// token-like strings are redacted before storage (redactSecrets).

export const JOB_STATUS = { QUEUED: "QUEUED", RUNNING: "RUNNING", SUCCEEDED: "SUCCEEDED", FAILED: "FAILED" } as const;
export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

export const DEFAULT_LEASE_MS = 5 * 60_000;
export const DEFAULT_MAX_ATTEMPTS = 5;
const BACKOFF_BASE_SECONDS = 30;
const BACKOFF_CAP_SECONDS = 3600;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_TEXT = 500;
const EXHAUSTED_MESSAGE = "The job stopped responding and ran out of retries.";

const enqueueSchema = z.object({
  orgId: z.string().min(1),
  type: z.string().min(1).max(100),
  idempotencyKey: z.string().min(1).max(200),
  payloadVersion: z.number().int().min(1).default(1),
  maxAttempts: z.number().int().min(1).max(20).default(DEFAULT_MAX_ATTEMPTS),
  runAt: z.date().optional(),
});

// Token-like strings that must never be stored in user-visible columns.
const SECRET_PATTERNS = [/github_pat_[A-Za-z0-9_]+/g, /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]+/g, /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]+/g, /Bearer\s+[A-Za-z0-9._~+/=-]+/gi];

/** Replaces token-like substrings (ghp_, github_pat_, sk-, Bearer ...) with [redacted]. Best effort, not a substitute for user-safe messages. */
export function redactSecrets(s: string): string {
  return SECRET_PATTERNS.reduce((acc, re) => acc.replace(re, "[redacted]"), s);
}

// Redact before truncating so a token cut in half at the limit cannot slip past the patterns.
const text = (s: string) => redactSecrets(s).slice(0, MAX_TEXT);

const idSchema = z.string().min(1).max(200);
const leaseMsSchema = z.number().int().min(1).max(24 * 3600_000).optional();
const fenceSchema = z.object({ id: idSchema, owner: idSchema, attempts: z.number().int().min(1) });
const heartbeatSchema = fenceSchema.extend({ leaseMs: leaseMsSchema, progress: z.string().max(10_000).optional() });
const failSchema = fenceSchema.extend({ userMessage: z.string().max(10_000), retryable: z.boolean().optional() });
const claimSchema = z.object({ owner: idSchema, leaseMs: leaseMsSchema, types: z.array(z.string().min(1).max(100)).optional() });

/** Delay before the next try after `attempts` tries so far: 30s, 60s, 120s ... capped at one hour. */
export function backoffSeconds(attempts: number): number {
  return Math.min(BACKOFF_CAP_SECONDS, BACKOFF_BASE_SECONDS * 2 ** Math.max(0, attempts - 1));
}

export type EnqueueInput = z.input<typeof enqueueSchema> & { payload?: unknown };

/** Idempotent per (orgId, idempotencyKey): a repeat returns the existing job untouched with created=false. */
export async function enqueueJob(db: DbClient, input: EnqueueInput): Promise<{ job: Job; created: boolean }> {
  const { payload, ...rest } = input;
  const data = enqueueSchema.parse(rest);
  const serialized = JSON.stringify(payload ?? {});
  if (serialized === undefined || Buffer.byteLength(serialized) > MAX_PAYLOAD_BYTES) {
    throw new Error("Job payload must be JSON and at most 64 KB.");
  }
  // createMany + skipDuplicates compiles to INSERT ... ON CONFLICT DO NOTHING, so a duplicate does not
  // abort a surrounding transaction the way a caught unique-violation would.
  const { count } = await db.job.createMany({
    data: [{
      orgId: data.orgId, type: data.type, idempotencyKey: data.idempotencyKey, payloadVersion: data.payloadVersion,
      maxAttempts: data.maxAttempts, payload: serialized, ...(data.runAt ? { nextAttemptAt: data.runAt } : {}),
    }],
    skipDuplicates: true,
  });
  const job = await db.job.findUniqueOrThrow({ where: { orgId_idempotencyKey: { orgId: data.orgId, idempotencyKey: data.idempotencyKey } } });
  return { job, created: count === 1 };
}

/** Marks expired-lease jobs that have no attempts left as FAILED so they are not retried forever. */
export async function failExhaustedJobs(db: DbClient, now = new Date()): Promise<number> {
  return db.$executeRaw`
    UPDATE "Job" SET "status" = 'FAILED', "lastError" = ${EXHAUSTED_MESSAGE}, "finishedAt" = ${now}, "updatedAt" = ${now},
      "leaseOwner" = NULL, "leaseExpiresAt" = NULL
    WHERE "status" = 'RUNNING' AND "leaseExpiresAt" < ${now} AND "attempts" >= "maxAttempts"`;
}

/**
 * Atomically claims the oldest due job: a QUEUED job whose nextAttemptAt has passed, or a RUNNING job whose
 * lease expired (takeover). One UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED) so concurrent
 * claimers never receive the same job. Increments attempts. Returns null when nothing is due.
 */
export async function claimNextJob(
  db: DbClient,
  opts: { owner: string; leaseMs?: number; types?: string[]; now?: Date },
): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const leaseUntil = new Date(now.getTime() + (opts.leaseMs ?? DEFAULT_LEASE_MS));
  claimSchema.parse(opts);
  await failExhaustedJobs(db, now);
  const typeFilter = opts.types?.length ? Prisma.sql`AND "type" IN (${Prisma.join(opts.types)})` : Prisma.empty;
  const due = Prisma.sql`"attempts" < "maxAttempts" AND (("status" = 'QUEUED' AND "nextAttemptAt" <= ${now}) OR ("status" = 'RUNNING' AND "leaseExpiresAt" < ${now}))`;
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET "status" = 'RUNNING', "leaseOwner" = ${opts.owner}, "leaseExpiresAt" = ${leaseUntil},
      "attempts" = "attempts" + 1, "startedAt" = COALESCE("startedAt", ${now}), "updatedAt" = ${now}
    WHERE "id" = (
      SELECT "id" FROM "Job" WHERE ${due} ${typeFilter}
      ORDER BY "nextAttemptAt", "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    ) AND ${due}
    RETURNING *`;
  return rows[0] ?? null;
}

// The operations below are fenced on the lease owner AND the attempt number returned by claimNextJob
// (job.attempts). Every claim increments attempts, so even when the same owner string reclaims a job
// after its lease expired, the earlier execution's heartbeat/complete/fail match no row and return
// null. A stale worker therefore cannot overwrite the current execution's result.

/** Extends the lease and optionally records progress. Null means the lease was lost. */
export async function heartbeatJob(
  db: DbClient,
  opts: { id: string; owner: string; attempts: number; leaseMs?: number; progress?: string; now?: Date },
): Promise<Job | null> {
  const v = heartbeatSchema.parse(opts);
  const now = opts.now ?? new Date();
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET "leaseExpiresAt" = ${new Date(now.getTime() + (v.leaseMs ?? DEFAULT_LEASE_MS))},
      "progress" = COALESCE(${v.progress === undefined ? null : text(v.progress)}, "progress"), "updatedAt" = ${now}
    WHERE "id" = ${v.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${v.owner} AND "attempts" = ${v.attempts}
    RETURNING *`;
  return rows[0] ?? null;
}

export async function completeJob(db: DbClient, opts: { id: string; owner: string; attempts: number; now?: Date }): Promise<Job | null> {
  const v = fenceSchema.parse(opts);
  const now = opts.now ?? new Date();
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET "status" = 'SUCCEEDED', "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "finishedAt" = ${now}, "updatedAt" = ${now}
    WHERE "id" = ${v.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${v.owner} AND "attempts" = ${v.attempts}
    RETURNING *`;
  return rows[0] ?? null;
}

/**
 * Replaces the payload of a job this execution still owns: a checkpoint of a long job (for example a cursor), so a retry
 * or takeover resumes from it. Pass the transaction that writes the work the checkpoint describes: the UPDATE locks the
 * job row until commit, so the work and the checkpoint commit together and a stale execution writes neither.
 * False means the lease was lost. Same rules as enqueue: references only, never credentials, at most 64 KB.
 */
export async function saveJobPayload(db: DbClient, opts: { id: string; owner: string; attempts: number; payload: unknown; now?: Date }): Promise<boolean> {
  const v = fenceSchema.parse(opts);
  const serialized = JSON.stringify(opts.payload ?? {});
  if (serialized === undefined || Buffer.byteLength(serialized) > MAX_PAYLOAD_BYTES) throw new Error("Job payload must be JSON and at most 64 KB.");
  const now = opts.now ?? new Date();
  const count = await db.$executeRaw`
    UPDATE "Job" SET "payload" = ${serialized}, "updatedAt" = ${now}
    WHERE "id" = ${v.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${v.owner} AND "attempts" = ${v.attempts}`;
  return count === 1;
}

/**
 * A long job finished one slice of its work and continues later: back to QUEUED and due now, keeping its payload.
 * maxAttempts grows by one so a continuation does not use up a retry (failures still do). Fenced like completeJob.
 */
export async function rescheduleJob(db: DbClient, opts: { id: string; owner: string; attempts: number; now?: Date }): Promise<Job | null> {
  const v = fenceSchema.parse(opts);
  const now = opts.now ?? new Date();
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET "status" = 'QUEUED', "nextAttemptAt" = ${now}, "maxAttempts" = "maxAttempts" + 1,
      "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "updatedAt" = ${now}
    WHERE "id" = ${v.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${v.owner} AND "attempts" = ${v.attempts}
    RETURNING *`;
  return rows[0] ?? null;
}

/**
 * Records a failed attempt. With attempts left (and retryable) the job returns to QUEUED with exponential
 * backoff; otherwise it becomes FAILED. `userMessage` is shown to users, so it must not contain secrets
 * or internals: log those server-side instead.
 */
export async function failJob(
  db: DbClient,
  opts: { id: string; owner: string; attempts: number; userMessage: string; retryable?: boolean; now?: Date },
): Promise<Job | null> {
  const v = failSchema.parse(opts);
  const now = opts.now ?? new Date();
  const retryable = v.retryable ?? true;
  const retry = Prisma.sql`(${retryable} AND "attempts" < "maxAttempts")`;
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET
      "status" = CASE WHEN ${retry} THEN 'QUEUED' ELSE 'FAILED' END,
      "nextAttemptAt" = CASE WHEN ${retry}
        THEN ${now} + make_interval(secs => LEAST(${BACKOFF_CAP_SECONDS}::double precision, ${BACKOFF_BASE_SECONDS}::double precision * power(2, "attempts" - 1)))
        ELSE "nextAttemptAt" END,
      "finishedAt" = CASE WHEN ${retry} THEN NULL ELSE ${now}::timestamp END,
      "lastError" = ${text(v.userMessage)}, "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "updatedAt" = ${now}
    WHERE "id" = ${v.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${v.owner} AND "attempts" = ${v.attempts}
    RETURNING *`;
  return rows[0] ?? null;
}

/**
 * Operator action: re-queue a FAILED job of this org with a fresh budget of DEFAULT_MAX_ATTEMPTS tries.
 * attempts is never reset, so attempt numbers stay unique per job and a stale execution from before the
 * retry can never match the fence of a later one. Null if not found or not FAILED.
 */
export async function retryFailedJob(db: DbClient, opts: { orgId: string; id: string; now?: Date }): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const count = await db.$executeRaw`
    UPDATE "Job" SET "status" = 'QUEUED', "maxAttempts" = "attempts" + ${DEFAULT_MAX_ATTEMPTS}, "nextAttemptAt" = ${now},
      "finishedAt" = NULL, "progress" = '', "updatedAt" = ${now}
    WHERE "id" = ${opts.id} AND "orgId" = ${opts.orgId} AND "status" = 'FAILED'`;
  return count === 1 ? db.job.findFirst({ where: { id: opts.id, orgId: opts.orgId } }) : null;
}
/** Org-scoped, newest first, cursor-paginated. Omits payload and lease owner. */
export async function listJobs(
  db: DbClient,
  opts: { orgId: string; status?: JobStatus; type?: string; limit?: number; cursor?: string },
) {
  const take = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const rows = await db.job.findMany({
    where: { orgId: opts.orgId, ...(opts.status ? { status: opts.status } : {}), ...(opts.type ? { type: opts.type } : {}) },
    select: {
      id: true, type: true, status: true, attempts: true, maxAttempts: true, nextAttemptAt: true, progress: true,
      lastError: true, createdAt: true, updatedAt: true, startedAt: true, finishedAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 0 } : {}),
  });
  const hasMore = rows.length > take;
  const items = hasMore ? rows.slice(0, take) : rows;
  return { items, nextCursor: hasMore ? rows[take].id : null };
}
