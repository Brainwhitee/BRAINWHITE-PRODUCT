import { Prisma, type Job } from "@prisma/client";
import { z } from "zod";
import type { DbClient } from "@/lib/db";

// Durable, tenant-scoped job persistence. Persistence and claim rules only: there is no runner here.
// Lifecycle: QUEUED -> RUNNING (leased) -> SUCCEEDED | back to QUEUED (retry with backoff) | FAILED.
// SUCCEEDED and FAILED are terminal and stay in the table so they can be inspected. FAILED can be
// re-queued by an operator with retryFailedJob. Callers do their own role checks; every function here
// that takes an orgId only ever touches that org's rows. claimNextJob is runner-level and crosses orgs.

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

const text = (s: string) => s.slice(0, MAX_TEXT);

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
  if (!opts.owner) throw new Error("A lease owner is required.");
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

// The operations below are fenced: they only apply while the caller still owns a RUNNING job. After a
// takeover the old owner's heartbeat/complete/fail match no row and return null, so a stale worker
// cannot overwrite the new owner's result.

/** Extends the lease and optionally records progress. Null means the lease was lost. */
export async function heartbeatJob(
  db: DbClient,
  opts: { id: string; owner: string; leaseMs?: number; progress?: string; now?: Date },
): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET "leaseExpiresAt" = ${new Date(now.getTime() + (opts.leaseMs ?? DEFAULT_LEASE_MS))},
      "progress" = COALESCE(${opts.progress === undefined ? null : text(opts.progress)}, "progress"), "updatedAt" = ${now}
    WHERE "id" = ${opts.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${opts.owner}
    RETURNING *`;
  return rows[0] ?? null;
}

export async function completeJob(db: DbClient, opts: { id: string; owner: string; now?: Date }): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET "status" = 'SUCCEEDED', "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "finishedAt" = ${now}, "updatedAt" = ${now}
    WHERE "id" = ${opts.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${opts.owner}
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
  opts: { id: string; owner: string; userMessage: string; retryable?: boolean; now?: Date },
): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const retryable = opts.retryable ?? true;
  const retry = Prisma.sql`(${retryable} AND "attempts" < "maxAttempts")`;
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job" SET
      "status" = CASE WHEN ${retry} THEN 'QUEUED' ELSE 'FAILED' END,
      "nextAttemptAt" = CASE WHEN ${retry}
        THEN ${now} + make_interval(secs => LEAST(${BACKOFF_CAP_SECONDS}::double precision, ${BACKOFF_BASE_SECONDS}::double precision * power(2, "attempts" - 1)))
        ELSE "nextAttemptAt" END,
      "finishedAt" = CASE WHEN ${retry} THEN NULL ELSE ${now}::timestamp END,
      "lastError" = ${text(opts.userMessage)}, "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "updatedAt" = ${now}
    WHERE "id" = ${opts.id} AND "status" = 'RUNNING' AND "leaseOwner" = ${opts.owner}
    RETURNING *`;
  return rows[0] ?? null;
}

/** Operator action: re-queue a FAILED job of this org with a fresh attempt budget. Null if not found or not FAILED. */
export async function retryFailedJob(db: DbClient, opts: { orgId: string; id: string; now?: Date }): Promise<Job | null> {
  const now = opts.now ?? new Date();
  const { count } = await db.job.updateMany({
    where: { id: opts.id, orgId: opts.orgId, status: JOB_STATUS.FAILED },
    data: { status: JOB_STATUS.QUEUED, attempts: 0, nextAttemptAt: now, finishedAt: null, progress: "" },
  });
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
