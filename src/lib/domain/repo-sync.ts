import type { Job } from "@prisma/client";
import type { DbClient } from "@/lib/db";
import { JOB_STATUS, enqueueJob } from "@/lib/domain/jobs";

// Manual repository sync as a durable job. Enqueue side only (no handler import, safe for server actions).
// The handler lives in src/lib/jobs/handlers/repo-sync.ts and is registered by the /api/jobs/run route.

export const REPO_SYNC_JOB = "repo.sync";
// A failing sync is retried twice with backoff (30s, 60s), then the job is FAILED and the user can sync again.
export const REPO_SYNC_MAX_ATTEMPTS = 3;
const keyPrefix = (repoId: string) => `${REPO_SYNC_JOB}:${repoId}:`;

/**
 * Queues one sync of a repository of `orgId`. Returns null when the repo is not in that org (cross-org ids never
 * reach the queue). Repeated calls while a sync job for the repo is QUEUED or RUNNING return that job (created=false).
 * Otherwise the key is the RUNNING SyncRun id or the current minute, so a double submit is one logical sync.
 * The schema has no queued state: a newly queued repo is set to the existing PENDING value.
 */
export async function requestRepoSync(db: DbClient, opts: { orgId: string; repoId: string }): Promise<{ job: Job; created: boolean } | null> {
  const repo = await db.repository.findFirst({
    where: { id: opts.repoId, orgId: opts.orgId },
    select: { id: true, syncRuns: { where: { status: "RUNNING" }, orderBy: { startedAt: "desc" }, take: 1, select: { id: true } } },
  });
  if (!repo) return null;

  const active = await db.job.findFirst({
    where: {
      orgId: opts.orgId,
      type: REPO_SYNC_JOB,
      status: { in: [JOB_STATUS.QUEUED, JOB_STATUS.RUNNING] },
      idempotencyKey: { startsWith: keyPrefix(repo.id) },
    },
  });
  if (active) return { job: active, created: false };

  const bucket = repo.syncRuns[0]?.id ?? `m${Math.floor(Date.now() / 60_000)}`;
  const res = await enqueueJob(db, {
    orgId: opts.orgId,
    type: REPO_SYNC_JOB,
    idempotencyKey: `${keyPrefix(repo.id)}${bucket}`,
    maxAttempts: REPO_SYNC_MAX_ATTEMPTS,
    payload: { repositoryId: repo.id },
  });
  // A live RUNNING run keeps its status so the handler's overlap guard (claimRepo) still sees it.
  if (res.created && !repo.syncRuns[0]) await db.repository.updateMany({ where: { id: repo.id, orgId: opts.orgId }, data: { syncStatus: "PENDING" } });
  return res;
}

/** Latest sync job of a repo (org-scoped) for the repo page. */
export async function latestRepoSyncJob(db: DbClient, opts: { orgId: string; repoId: string }) {
  return db.job.findFirst({
    where: { orgId: opts.orgId, type: REPO_SYNC_JOB, idempotencyKey: { startsWith: keyPrefix(opts.repoId) } },
    orderBy: { createdAt: "desc" },
    select: { status: true, attempts: true, maxAttempts: true, createdAt: true },
  });
}
