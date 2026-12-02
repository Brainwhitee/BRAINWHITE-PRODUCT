// OSS mode: a signed-in, GitHub-linked user asks for a public GitHub repo to be added to the shared index
// (docs/plans/2026-12-02-v2-plan-revised.md section 5). The repo is checked with the USER's own GitHub token
// (never a server token), stored once under the SYSTEM org as PUBLIC_SHARED, and a durable "repo.sync" job is
// queued. Until the job runner and a repo.sync handler land (PR #42 and its follow-up), the job stays QUEUED.
import { z } from "zod";
import type { DbClient } from "@/lib/db";
import { isOssModeEnabled, ossDailyNewRepos, ossMaxRepoMb } from "@/lib/config";
import { decrypt } from "@/lib/crypto";
import { fetchWithRetry, rateLimitHint } from "@/lib/github-fetch";
import { rateLimit } from "@/lib/rate-limit";
import { enqueueJob } from "@/lib/domain/jobs";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";

export const OSS_SYNC_JOB_TYPE = "repo.sync";
export const OSS_USER_DAILY_NEW_REPOS = 3;
/** Repo requests (new or already shared) per user per hour, checked before any GitHub call or audit write. */
export const OSS_USER_HOURLY_REQUESTS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// GitHub owners are 1-39 letters, digits or hyphens; repo names are 1-100 of [A-Za-z0-9._-] and never "." or "..".
const FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const inputSchema = z.string().trim().regex(FULL_NAME, "Enter a public GitHub repository as owner/name.");

const githubRepoSchema = z.object({
  id: z.number().int(),
  full_name: z.string().regex(FULL_NAME),
  private: z.boolean(),
  visibility: z.string().optional(),
  archived: z.boolean(),
  disabled: z.boolean(),
  size: z.number().int().nonnegative(), // KB
  default_branch: z.string().min(1).max(255),
});

export type OssRequester = { id: string; status: string; githubUserId: string | null; githubTokenEnc: string | null };
export type OssRepoErrorCode =
  | "disabled" | "unauthenticated" | "invalid" | "not_linked" | "github_auth" | "not_found" | "private"
  | "archived" | "too_large" | "github_unavailable" | "user_quota" | "global_quota" | "conflict" | "rate_limited";
export type OssRepoResult =
  | { ok: true; data: { repositoryId: string; jobId: string; jobStatus: string; created: boolean } }
  | { ok: false; code: OssRepoErrorCode; error: string };

const fail = (code: OssRepoErrorCode, error: string): OssRepoResult => ({ ok: false, code, error });

type Opts = { fetchImpl?: typeof fetch };

/**
 * Adds a public GitHub repo to the shared OSS index, or reuses the existing shared copy. Quotas apply only to
 * repos that are new to the index: 3 per user per 24 h and OSS_DAILY_NEW_REPOS across all users. Each user gets
 * OSS_USER_HOURLY_REQUESTS calls per hour; every call within that limit is written to the SYSTEM org's audit log.
 */
export async function requestPublicRepoTx(
  client: DbClient,
  user: OssRequester | null,
  rawInput: unknown,
  opts: Opts = {},
): Promise<OssRepoResult> {
  if (!isOssModeEnabled()) return fail("disabled", "Public repositories are not available.");
  if (!user || user.status !== "ACTIVE") return fail("unauthenticated", "Sign in to add a repository.");
  // Before any GitHub call or audit row, so a scripted caller cannot turn this into unbounded writes and API calls.
  if (!(await rateLimit(client, `oss:repo-request:user:${user.id}`, OSS_USER_HOURLY_REQUESTS, HOUR_MS)).ok) {
    return fail("rate_limited", "Too many repository requests. Try again in an hour.");
  }
  const system = await getOrCreateSystemOrg(client);
  const { result, target } = await handle(client, system.id, user, rawInput, opts);
  await client.auditLog.create({
    data: { orgId: system.id, actorId: user.id, action: result.ok ? "oss.repo_requested" : "oss.repo_request_denied", target },
  });
  return result;
}

async function handle(
  client: DbClient,
  systemOrgId: string,
  user: OssRequester,
  rawInput: unknown,
  opts: Opts,
): Promise<{ result: OssRepoResult; target: string }> {
  const input = inputSchema.safeParse(rawInput);
  if (!input.success) return { result: fail("invalid", input.error.issues[0].message), target: "invalid" };
  const requested = input.data.toLowerCase();
  const denied = (code: OssRepoErrorCode, error: string) => ({ result: fail(code, error), target: `${code}:${requested}` });

  if (!user.githubUserId || !user.githubTokenEnc) {
    return denied("not_linked", "Connect your GitHub account before adding a repository.");
  }
  let token: string;
  try {
    token = decrypt(user.githubTokenEnc);
  } catch {
    return denied("github_auth", "Your GitHub connection has expired. Reconnect GitHub and try again.");
  }

  const res = await fetchWithRetry(
    `https://api.github.com/repos/${requested}`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "brainwhite" } },
    { maxAttempts: 2, maxWaitMs: 2000, fetchImpl: opts.fetchImpl },
  ).catch((e: unknown) => {
    console.error("[oss] GitHub repository lookup failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  if (!res) return denied("github_unavailable", "GitHub could not be reached. Try again in a few minutes.");
  if (res.status === 401) return denied("github_auth", "Your GitHub connection has expired. Reconnect GitHub and try again.");
  if (res.status === 404) return denied("not_found", "That repository does not exist or is not public.");
  if (!res.ok) {
    // The lookup runs on the user's own GitHub token, so a server-side token hint would be wrong here.
    const limited = rateLimitHint(res) !== null;
    return denied(
      "github_unavailable",
      limited ? "Your GitHub account has reached its API rate limit. Try again later." : "GitHub could not check that repository. Try again later.",
    );
  }
  const gh = githubRepoSchema.safeParse(await res.json().catch(() => null));
  if (!gh.success) return denied("github_unavailable", "GitHub returned an unexpected response. Try again later.");
  const repo = gh.data;
  if (repo.private || (repo.visibility !== undefined && repo.visibility !== "public")) {
    return denied("private", "Only public repositories can be added.");
  }
  if (repo.archived || repo.disabled) return denied("archived", "Archived or disabled repositories cannot be added.");
  const maxMb = ossMaxRepoMb();
  if (repo.size > maxMb * 1024) return denied("too_large", `This repository is larger than the ${maxMb} MB limit.`);

  const location = repo.full_name.toLowerCase();
  const branch = repo.default_branch;
  const githubRepoId = String(repo.id);
  const where = { orgId: systemOrgId, visibility: "PUBLIC_SHARED" as const };
  const sharedTarget = (outcome: string) => `${location}@${branch}:${outcome}`;

  // Matching on GitHub's id as well keeps one shared copy when a repo was renamed since it was first added.
  const existing = await client.repository.findFirst({
    where: { ...where, OR: [{ githubRepoId }, { source: "github", location, branch }] },
    select: { id: true, location: true },
  });
  let repositoryId = existing?.id;
  const indexedLocation = existing?.location ?? location;
  let created = false;

  if (!repositoryId) {
    const recent = await client.project.count({ where: { orgId: systemOrgId, createdAt: { gte: new Date(Date.now() - DAY_MS) } } });
    if (recent >= ossDailyNewRepos()) {
      return denied("global_quota", "Brainwhite has reached today's limit for new public repositories. Try again tomorrow.");
    }
    const quota = await rateLimit(client, `oss:new-repo:user:${user.id}`, OSS_USER_DAILY_NEW_REPOS, DAY_MS);
    if (!quota.ok) {
      return denied("user_quota", `You can add up to ${OSS_USER_DAILY_NEW_REPOS} new repositories a day. Try again tomorrow.`);
    }
    const project = await client.project.create({
      data: { orgId: systemOrgId, name: repo.full_name, description: `Shared public repository github.com/${repo.full_name}` },
      select: { id: true },
    });
    // ON CONFLICT DO NOTHING against the partial unique index: a concurrent request that inserted the same
    // repo first wins, and this one reads the winner instead of aborting the transaction.
    const { count } = await client.repository.createMany({
      data: [{
        orgId: systemOrgId, projectId: project.id, name: repo.full_name, source: "github", location, branch,
        visibility: "PUBLIC_SHARED", githubRepoId, sizeKb: repo.size,
      }],
      skipDuplicates: true,
    });
    created = count === 1;
    if (!created) await client.project.delete({ where: { id: project.id } });
    repositoryId = (await client.repository.findFirst({ where: { ...where, source: "github", location, branch }, select: { id: true } }))?.id;
    if (!repositoryId) return denied("conflict", "This repository could not be added. Try again later.");
  }

  const { job } = await enqueueJob(client, {
    orgId: systemOrgId,
    type: OSS_SYNC_JOB_TYPE,
    idempotencyKey: `oss.index:${indexedLocation}`,
    payload: { repositoryId },
  });
  return {
    result: { ok: true, data: { repositoryId, jobId: job.id, jobStatus: job.status, created } },
    target: sharedTarget(created ? "created" : "reused"),
  };
}
