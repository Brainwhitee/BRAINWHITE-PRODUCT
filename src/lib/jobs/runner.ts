import { randomUUID } from "crypto";
import type { Job } from "@prisma/client";
import { db } from "@/lib/db";
import { DEFAULT_LEASE_MS, claimNextJob, completeJob, failJob, heartbeatJob } from "@/lib/domain/jobs";

// Durable job runner. It claims due jobs (see src/lib/domain/jobs.ts), runs the handler registered for the
// job type, and records the outcome. State lives only in the database, so a crashed or timed-out invocation
// loses nothing: its lease expires and a later invocation takes the job over.
//
// HANDLERS MUST BE IDEMPOTENT. Delivery is at-least-once: a job can run more than once (retry after a
// failure, or takeover after a crash or an expired lease while the first execution was still alive). A
// handler must produce the same end state when run again, and must keep each run short (chunk long work
// into several small jobs, recording progress with ctx.heartbeat). Handlers resolve secrets themselves from
// the job payload's ids; they never receive credentials from the runner.

export type JobContext = {
  /** Extends the lease and records user-visible progress (fixed text only). Throws LeaseLostError if the job was taken over. */
  heartbeat: (progress?: string) => Promise<void>;
};
export type JobHandler = (job: Job, ctx: JobContext) => Promise<void>;

/** Throw from a handler when retrying cannot help (bad payload, missing resource). The job fails terminally. */
export class PermanentJobError extends Error {
  constructor(message = "permanent job failure") {
    super(message);
    this.name = "PermanentJobError";
  }
}
/** Thrown by ctx.heartbeat when another runner owns the job now. The runner then writes nothing. */
export class LeaseLostError extends Error {
  constructor() {
    super("job lease lost");
    this.name = "LeaseLostError";
  }
}

// Fixed, user-safe texts stored in Job.lastError. err.message is never stored.
export const JOB_FAILURE_MESSAGES = {
  noHandler: "No handler registered for this job type.",
  permanent: "The job could not be completed.",
  unexpected: "The job failed unexpectedly.",
} as const;

const handlers = new Map<string, JobHandler>();

/** Registers the handler for a job type. The registry starts empty; later changes register real handlers. */
export function registerJobHandler(type: string, handler: JobHandler): void {
  if (!type || handlers.has(type)) throw new Error(`A job handler for "${type}" is already registered or the type is empty.`);
  handlers.set(type, handler);
}

export type RunSummary = { claimed: number; succeeded: number; failed: number; leaseLost: number; stopped: "idle" | "budget" | "maxJobs" };
export type RunOptions = {
  budgetMs: number;
  maxJobs: number;
  leaseMs?: number;
  /** Restrict to these job types. Omit to claim every type (jobs without a handler then fail terminally). */
  types?: string[];
};

function classify(err: unknown): { message: string; retryable: boolean; leaseLost: boolean } {
  if (err instanceof LeaseLostError) return { message: JOB_FAILURE_MESSAGES.unexpected, retryable: true, leaseLost: true };
  if (err instanceof PermanentJobError) return { message: JOB_FAILURE_MESSAGES.permanent, retryable: false, leaseLost: false };
  return { message: JOB_FAILURE_MESSAGES.unexpected, retryable: true, leaseLost: false };
}

async function execute(job: Job, owner: string, leaseMs: number, summary: RunSummary): Promise<void> {
  const fence = { id: job.id, owner, attempts: job.attempts };
  const handler = handlers.get(job.type);
  if (!handler) {
    await failJob(db, { ...fence, userMessage: JOB_FAILURE_MESSAGES.noHandler, retryable: false });
    summary.failed++;
    return;
  }

  let lost = false;
  const beat = async (progress?: string) => {
    const row = await heartbeatJob(db, { ...fence, leaseMs, progress });
    if (!row) {
      lost = true;
      throw new LeaseLostError();
    }
  };
  // Keep the lease alive while the handler runs; ctx.heartbeat adds progress on top.
  const timer = setInterval(() => {
    beat().catch((e: unknown) => {
      if (!(e instanceof LeaseLostError)) console.error("[jobs] heartbeat failed", e instanceof Error ? e.name : "unknown error");
    });
  }, Math.max(1000, Math.floor(leaseMs / 3)));

  try {
    await handler(job, { heartbeat: beat });
    clearInterval(timer);
    if (lost || !(await completeJob(db, fence))) {
      summary.leaseLost++;
      return;
    }
    summary.succeeded++;
  } catch (err) {
    clearInterval(timer);
    const c = classify(err);
    console.error("[jobs] handler failed", job.type, err instanceof Error ? err.name : "unknown error");
    const row = c.leaseLost || lost ? null : await failJob(db, { ...fence, userMessage: c.message, retryable: c.retryable });
    if (row) summary.failed++;
    else summary.leaseLost++;
  } finally {
    clearInterval(timer);
  }
}

/**
 * Claims and runs due jobs one at a time until nothing is due, maxJobs have been started, or the time budget
 * is nearly spent (no new job starts once less than 20% of budgetMs, at most 30s, remains). Each invocation
 * uses its own random lease owner, so concurrent invocations never share a job.
 */
export async function runDueJobs(opts: RunOptions): Promise<RunSummary> {
  const owner = `runner-${randomUUID()}`;
  const leaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
  const started = Date.now();
  const reserveMs = Math.min(30_000, opts.budgetMs * 0.2);
  const summary: RunSummary = { claimed: 0, succeeded: 0, failed: 0, leaseLost: 0, stopped: "idle" };
  const types = opts.types?.length ? opts.types : undefined;

  for (;;) {
    if (summary.claimed >= opts.maxJobs) return { ...summary, stopped: "maxJobs" };
    if (Date.now() - started >= opts.budgetMs - reserveMs) return { ...summary, stopped: "budget" };
    const job = await claimNextJob(db, { owner, leaseMs, types });
    if (!job) return summary;
    summary.claimed++;
    await execute(job, owner, leaseMs, summary);
  }
}
