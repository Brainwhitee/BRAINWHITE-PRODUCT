import { z } from "zod";
import { db } from "@/lib/db";
import { claimRepo, syncRepository } from "@/lib/analyser/pipeline";
import { PermanentJobError, registerJobHandler, type JobHandler } from "@/lib/jobs/runner";
import { PUSH_SYNC_JOB, REPO_SYNC_JOB } from "@/lib/domain/repo-sync";
import { pushSyncHandler } from "@/lib/jobs/handlers/push-sync";

const payloadSchema = z.object({ repositoryId: z.string().min(1).max(200) });

// Idempotent: a retry or lease takeover just runs another sync of the same repo. Overlap is guarded by claimRepo
// (refuses while another run of the repo is RUNNING and younger than SYNC_TAKEOVER_MS), which fails this attempt so
// the runner retries it later. syncRepository records its own failure on the repo and SyncRun and returns normally,
// so the handler reads the SyncRun to report the truth: a FAILED run throws and the job is retried or FAILED.
export const repoSyncHandler: JobHandler = async (job, ctx) => {
  let raw: unknown;
  try {
    raw = JSON.parse(job.payload);
  } catch {
    throw new PermanentJobError("payload is not JSON");
  }
  const payload = payloadSchema.safeParse(raw);
  if (!payload.success) throw new PermanentJobError("invalid payload");

  // The org filter is the tenant check: a repository id from another org is "not found" here.
  const repo = await db.repository.findFirst({ where: { id: payload.data.repositoryId, orgId: job.orgId }, select: { id: true } });
  if (!repo) throw new PermanentJobError("repository not found in the job's organisation");

  await ctx.heartbeat("Starting sync");
  if (!(await claimRepo(repo.id))) throw new Error("another sync of this repository is running");
  const runId = await syncRepository(repo.id);
  await ctx.heartbeat("Sync finished");

  const run = await db.syncRun.findUnique({ where: { id: runId }, select: { status: true } });
  if (run?.status !== "SUCCESS") throw new Error("sync run did not succeed");
};

let registered = false;
/** Registers every job handler of this build. Called by the /api/jobs/run route and the development-only trigger. */
export function registerJobHandlers(): void {
  if (registered) return;
  registered = true;
  registerJobHandler(REPO_SYNC_JOB, repoSyncHandler);
  registerJobHandler(PUSH_SYNC_JOB, pushSyncHandler);
}
