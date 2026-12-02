import { randomUUID } from "crypto";
import type { Job, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { DEFAULT_LEASE_MS, claimNextJob, completeJob, failJob, heartbeatJob, rescheduleJob, saveJobPayload } from "@/lib/domain/jobs";

// Durable job runner. State lives only in the database: a crashed or timed-out invocation loses nothing, its lease
// expires and a later invocation takes the job over.
// HANDLERS MUST BE IDEMPOTENT and short (delivery is at-least-once: retries and takeovers re-run a job; chunk long
// work into small jobs and record progress via ctx.heartbeat, or checkpoint and return CONTINUE_JOB to do the rest in a
// later claim). Handlers resolve secrets themselves; the runner passes none.

export type JobContext = {
  /** Extends the lease, records fixed-text progress. Throws LeaseLostError if the job was taken over. */
  heartbeat: (progress?: string) => Promise<void>;
  /** Epoch ms by which this invocation must have returned (the runner's budget). Long handlers stop starting work before it. */
  deadline: number;
  /**
   * Replaces the job payload with a checkpoint inside `tx`. The UPDATE row-locks the job until commit, so the checkpoint and
   * the work it describes commit together. Throws LeaseLostError if the job was taken over (the transaction rolls back).
   */
  checkpoint: (tx: Prisma.TransactionClient, payload: unknown) => Promise<void>;
};
/** Returned by a handler that checkpointed and has more to do: the job is re-queued, due now, with its current payload. */
export const CONTINUE_JOB = { continue: true } as const;
export type JobHandler = (job: Job, ctx: JobContext) => Promise<void | typeof CONTINUE_JOB>;
// Upper bound on claims of one job (continuations included), so a handler that never finishes cannot loop forever.
export const MAX_JOB_CLAIMS = 1000;

/** Throw when retrying cannot help (bad payload, missing resource): the job fails terminally. */
export class PermanentJobError extends Error {
  name = "PermanentJobError";
  constructor(message = "permanent job failure") {
    super(message);
  }
}
/** Thrown by ctx.heartbeat when another runner owns the job now. The runner then writes nothing. */
export class LeaseLostError extends Error {
  name = "LeaseLostError";
  constructor() {
    super("job lease lost");
  }
}
// Fixed, user-safe texts stored in Job.lastError. err.message is never stored.
export const JOB_FAILURE_MESSAGES = {
  permanent: "The job could not be completed.",
  tooLong: "The job did not finish within its step limit.",
  unexpected: "The job failed unexpectedly.",
} as const;

const handlers = new Map<string, JobHandler>();

/** Registers the handler for a job type. The registry starts empty; later changes register real handlers. */
export function registerJobHandler(type: string, handler: JobHandler): void {
  if (!type || handlers.has(type)) throw new Error(`A job handler for "${type}" is already registered or the type is empty.`);
  handlers.set(type, handler);
}

export type RunSummary = { claimed: number; succeeded: number; continued: number; failed: number; leaseLost: number; stopped: "idle" | "budget" | "maxJobs" };
export type RunOptions = {
  budgetMs: number;
  maxJobs: number;
  leaseMs?: number;
  /** Restrict to these types. Only types with a registered handler are ever claimed (none registered: nothing claimed); others stay QUEUED. */
  types?: string[];
};

function classify(err: unknown): { message: string; retryable: boolean; leaseLost: boolean } {
  if (err instanceof PermanentJobError) return { message: JOB_FAILURE_MESSAGES.permanent, retryable: false, leaseLost: false };
  return { message: JOB_FAILURE_MESSAGES.unexpected, retryable: true, leaseLost: err instanceof LeaseLostError };
}
async function execute(job: Job, owner: string, leaseMs: number, deadline: number, summary: RunSummary): Promise<void> {
  const fence = { id: job.id, owner, attempts: job.attempts };
  const handler = handlers.get(job.type);
  if (!handler) {
    // Unreachable (only registered types are claimed). Retry rather than lose the job.
    await failJob(db, { ...fence, userMessage: JOB_FAILURE_MESSAGES.unexpected, retryable: true });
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

  const checkpoint = async (tx: Prisma.TransactionClient, payload: unknown) => {
    if (await saveJobPayload(tx, { ...fence, payload })) return;
    lost = true;
    throw new LeaseLostError();
  };

  let failure: unknown;
  let result: void | typeof CONTINUE_JOB = undefined;
  try {
    result = await handler(job, { heartbeat: beat, deadline, checkpoint });
  } catch (err) {
    failure = err ?? new Error("unknown");
  } finally {
    clearInterval(timer);
  }

  // DB errors from completeJob/failJob propagate to runDueJobs: the job stays RUNNING until its lease expires.
  if (failure === undefined && result?.continue) {
    if (lost) summary.leaseLost++;
    else if (job.attempts >= MAX_JOB_CLAIMS) {
      if (await failJob(db, { ...fence, userMessage: JOB_FAILURE_MESSAGES.tooLong, retryable: false })) summary.failed++;
      else summary.leaseLost++;
    } else if (await rescheduleJob(db, fence)) summary.continued++;
    else summary.leaseLost++;
    return;
  }
  if (failure === undefined) {
    if (lost || !(await completeJob(db, fence))) summary.leaseLost++;
    else summary.succeeded++;
    return;
  }
  const c = classify(failure);
  console.error("[jobs] handler failed", job.type, failure instanceof Error ? failure.name : "unknown error");
  if (c.leaseLost || lost) {
    summary.leaseLost++;
    return;
  }
  const row = await failJob(db, { ...fence, userMessage: c.message, retryable: c.retryable });
  if (row) summary.failed++;
  else summary.leaseLost++;
}

/**
 * Claims and runs due jobs one at a time until none are due, maxJobs started, or less than 20% of budgetMs (max 30s)
 * remains. Each invocation has its own random lease owner, so concurrent invocations never share a job.
 */
export async function runDueJobs(opts: RunOptions): Promise<RunSummary> {
  const owner = `runner-${randomUUID()}`;
  const leaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
  const started = Date.now();
  const reserveMs = Math.min(30_000, opts.budgetMs * 0.2);
  const summary: RunSummary = { claimed: 0, succeeded: 0, continued: 0, failed: 0, leaseLost: 0, stopped: "idle" };
  const types = opts.types?.length ? opts.types.filter((x) => handlers.has(x)) : [...handlers.keys()];
  if (types.length === 0) return summary; // nothing this build can run: claim nothing

  for (;;) {
    if (summary.claimed >= opts.maxJobs) return { ...summary, stopped: "maxJobs" };
    if (Date.now() - started >= opts.budgetMs - reserveMs) return { ...summary, stopped: "budget" };
    const job = await claimNextJob(db, { owner, leaseMs, types });
    if (!job) return summary;
    summary.claimed++;
    try {
      await execute(job, owner, leaseMs, started + opts.budgetMs, summary);
    } catch (e) {
      // Result could not be written (DB error): the job stays RUNNING until its lease expires. Return the partial summary.
      console.error("[jobs] could not record job result", e instanceof Error ? e.name : "unknown error");
      summary.failed++;
      return summary;
    }
  }
}
