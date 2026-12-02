import type { Job } from "@prisma/client";
import { z } from "zod";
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

/**
 * Full imports in progress: SyncRun ids whose import checkpoint sits in the payload of a QUEUED or RUNNING repo.sync job.
 * Such a run is owned by the job runner (it may span many invocations and much longer than one request), so the stale-sync
 * recovery and the incremental sync's lock leave it alone. orgId/repoId narrow the search; exceptJobId skips the caller.
 */
export async function activeImportRunIds(db: DbClient, opts: { orgId?: string; repoId?: string; exceptJobId?: string } = {}): Promise<{ repoId: string; runId: string }[]> {
  const jobs = await db.job.findMany({
    where: {
      type: REPO_SYNC_JOB,
      status: { in: [JOB_STATUS.QUEUED, JOB_STATUS.RUNNING] },
      payload: { contains: '"import"' },
      ...(opts.orgId ? { orgId: opts.orgId } : {}),
      ...(opts.repoId ? { idempotencyKey: { startsWith: keyPrefix(opts.repoId) } } : {}),
      ...(opts.exceptJobId ? { id: { not: opts.exceptJobId } } : {}),
    },
    select: { payload: true },
    take: 1000,
  });
  return jobs.flatMap((j) => {
    const p = ownedRun.safeParse(safeJson(j.payload));
    return p.success ? [{ repoId: p.data.repositoryId, runId: p.data.import.runId }] : [];
  });
}
const ownedRun = z.object({ repositoryId: z.string(), import: z.object({ runId: z.string() }) });
function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null; // not a checkpoint
  }
}

/**
 * Boot-time recovery: a restart mid-sync leaves runs on RUNNING forever. Fails runs older than `cutoff`, except full
 * imports a live job still owns, and sets repos without a live run to FAILED.
 */
export async function failStaleSyncRuns(db: DbClient, cutoff: Date): Promise<void> {
  const owned = await activeImportRunIds(db);
  const runIds = owned.map((o) => o.runId);
  await db.syncRun.updateMany({
    where: { status: "RUNNING", startedAt: { lt: cutoff }, id: { notIn: runIds } },
    data: { status: "FAILED", finishedAt: new Date(), error: "Interrupted (server restarted)", progress: "Failed" },
  });
  await db.repository.updateMany({
    where: { syncStatus: "RUNNING", id: { notIn: owned.map((o) => o.repoId) }, syncRuns: { none: { status: "RUNNING", startedAt: { gte: cutoff } } } },
    data: { syncStatus: "FAILED" },
  });
}
