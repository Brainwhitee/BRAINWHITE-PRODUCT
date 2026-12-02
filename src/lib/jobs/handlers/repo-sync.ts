import { z } from "zod";
import { db } from "@/lib/db";
import { syncChunkBudgetMs } from "@/lib/config";
import { claimRepo } from "@/lib/analyser/pipeline";
import { importCheckpointSchema, runImportSlice, startImportRun, type ImportCheckpoint } from "@/lib/analyser/chunked-import";
import { CONTINUE_JOB, LeaseLostError, PermanentJobError, registerJobHandler, type JobHandler } from "@/lib/jobs/runner";
import { REPO_SYNC_JOB, activeImportRunIds } from "@/lib/domain/repo-sync";

// The payload starts as { repositoryId } and carries the import checkpoint once the import has started.
const payloadSchema = z.object({ repositoryId: z.string().min(1).max(200), import: importCheckpointSchema.optional() });
// No new import step starts later than this before the runner's deadline: one step must fit in it.
const STEP_RESERVE_MS = 30_000;

// A repo.sync job is one resumable full import (src/lib/analyser/chunked-import.ts). Each claim works until the chunk budget
// (SYNC_CHUNK_BUDGET_MS) or the runner deadline, then returns CONTINUE_JOB and the job is re-queued with its checkpoint.
// Every import step commits together with the checkpoint, fenced on this execution's lease, so a retry, a takeover or a
// crash resumes at the last committed step and a stale execution writes nothing. The SyncRun stays RUNNING throughout.
// Overlap: a fresh job first passes claimRepo (no other recent sync, no other running import), then opens the run under a
// row lock on the repository, so two jobs of one repo can never both start an import.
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

  const stopAt = Math.min(Date.now() + syncChunkBudgetMs(), ctx.deadline - STEP_RESERVE_MS);
  const save = (tx: Parameters<typeof ctx.checkpoint>[0], cp: ImportCheckpoint) => ctx.checkpoint(tx, { repositoryId: repo.id, import: cp });
  let cp = payload.data.import ?? null;
  if (!cp) {
    await ctx.heartbeat("Starting sync");
    if (!(await claimRepo(repo.id))) throw new Error("another sync of this repository is running");
    cp = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Repository" WHERE "id" = ${repo.id} FOR UPDATE`;
      if ((await activeImportRunIds(tx, { orgId: job.orgId, repoId: repo.id, exceptJobId: job.id })).length) return null;
      const first = await startImportRun(tx, repo.id);
      await save(tx, first);
      return first;
    });
    if (!cp) {
      await ctx.heartbeat("Another sync of this repository is already in progress");
      return; // that import covers this request
    }
  } else {
    const run = await db.syncRun.findFirst({ where: { id: cp.runId, repoId: repo.id }, select: { status: true } });
    if (run?.status === "SUCCESS") return; // finished; only the job result was not recorded
    if (run?.status !== "RUNNING") throw new PermanentJobError("the sync run was closed");
  }

  try {
    cp = await runImportSlice(repo.id, cp, { save, hasTime: () => Date.now() < stopAt });
  } catch (e) {
    if (e instanceof LeaseLostError) throw e; // the new owner continues the run
    console.error("[repo-sync] import step failed", describeErrorForLog(e));
    // Retries resume the same run; only the last attempt closes it.
    if (job.attempts >= job.maxAttempts) await failRun(repo.id, cp.runId, e);
    throw e;
  }
  if (cp.phase !== "done") {
    await ctx.heartbeat("Import in progress");
    return CONTINUE_JOB;
  }
  await ctx.heartbeat("Sync finished");
};

// SyncRun.error is shown on the repository page to every member of the org, so it never carries exception text (URLs,
// file paths, SQL, tokens). The failure is mapped to fixed user-safe text; the server log gets the error name and code
// only. Open PR #52 (fix/sync-run-error-text) adds the shared src/lib/analyser/sync-error.ts with the same texts; this
// local copy is replaced by it once both are merged.
export const SYNC_RUN_ERROR_TEXT = {
  rateLimit: "GitHub rate limit reached. Try again later.",
  download: "Could not download the repository from GitHub. Check the owner/name, branch and access permissions.",
  location: "The repository location is not valid. Use owner/name for GitHub repositories.",
  localDisabled: "Local folder sources are not enabled on this server.",
  unknown: "The sync failed. Try again; if it keeps failing, contact support.",
} as const;

export function syncRunErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  if (/rate limit/i.test(msg)) return SYNC_RUN_ERROR_TEXT.rateLimit;
  if (/must look like owner\/name/i.test(msg)) return SYNC_RUN_ERROR_TEXT.location;
  if (/local folder sources are disabled/i.test(msg)) return SYNC_RUN_ERROR_TEXT.localDisabled;
  if (/^GitHub (download|fetch|request) failed/i.test(msg) || /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(msg)) {
    return SYNC_RUN_ERROR_TEXT.download;
  }
  return SYNC_RUN_ERROR_TEXT.unknown;
}

// Name and code only: exception messages can contain tokens in URLs, file paths and SQL.
function describeErrorForLog(e: unknown): string {
  if (!(e instanceof Error)) return "non-error thrown";
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" || typeof code === "number" ? `${e.name} (${code})` : e.name;
}

async function failRun(repoId: string, runId: string, e: unknown) {
  const error = syncRunErrorText(e);
  await db.$transaction([
    db.syncRun.updateMany({ where: { id: runId, status: "RUNNING" }, data: { status: "FAILED", finishedAt: new Date(), error, progress: "Failed" } }),
    db.repository.update({ where: { id: repoId }, data: { syncStatus: "FAILED" } }),
  ]);
}

let registered = false;
/** Registers every job handler of this build. Called by the /api/jobs/run route and the development-only trigger. */
export function registerJobHandlers(): void {
  if (registered) return;
  registered = true;
  registerJobHandler(REPO_SYNC_JOB, repoSyncHandler);
}
