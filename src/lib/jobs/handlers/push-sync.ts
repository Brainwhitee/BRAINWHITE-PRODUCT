import { z } from "zod";
import { db } from "@/lib/db";
import { syncAuto } from "@/lib/analyser/incremental";
import { PermanentJobError, type JobHandler } from "@/lib/jobs/runner";
import { changeSetSchema } from "@/lib/domain/repo-sync";

const payloadSchema = z.object({ repositoryId: z.string().min(1).max(200), change: changeSetSchema });

// Push-driven sync: incremental when safe, full otherwise (decided by syncAuto/planSync). Idempotent: a retry or
// lease takeover re-plans against the repo's current lastSyncedSha. syncAuto returns "" when another sync of the
// repo holds the lock, and records failures on the SyncRun without throwing, so the handler reads the run to report
// the truth and the runner retries a busy or failed attempt.
export const pushSyncHandler: JobHandler = async (job, ctx) => {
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
  const runId = await syncAuto(repo.id, { ...payload.data.change });
  if (!runId) throw new Error("another sync of this repository is running");
  await ctx.heartbeat("Sync finished");

  const run = await db.syncRun.findUnique({ where: { id: runId }, select: { status: true } });
  if (run?.status !== "SUCCESS") throw new Error("sync run did not succeed");
};
