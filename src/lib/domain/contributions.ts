// OSS contributor mode: one contributor working on one upstream issue of a PUBLIC_SHARED repo
// (docs/plans/2026-12-02-v2-plan-revised.md section 5). Every GitHub call uses the contributor's own OAuth token,
// never a server token, so rate limits and visibility are the contributor's. Repo access always goes through
// canReadPublicRepo, so team repos and a disabled flag both look like "not found".
import { cache } from "react";
import { Prisma, type Contribution, type ContributionStatus } from "@prisma/client";
import { z } from "zod";
import type { DbClient } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { fetchWithRetry } from "@/lib/github-fetch";
import { SYSTEM_ORG_SLUG, canReadPublicRepo } from "@/lib/domain/oss";
import { isOssModeEnabled } from "@/lib/config";

export type ContributionUser = { id: string; status: string; githubUsername: string | null; githubTokenEnc: string | null };
export type StarterIssue = { number: number; title: string; url: string; labels: string[]; updatedAt: string };
export type ContributionErrorCode = "not_found" | "invalid" | "github_not_connected" | "github_unavailable";

// Messages are user-safe: callers may show them as-is.
export class ContributionError extends Error {
  constructor(public readonly code: ContributionErrorCode, message: string) {
    super(message);
    this.name = "ContributionError";
  }
}

export const STARTER_LABELS = ["good first issue", "help wanted"] as const;
export const MAX_STARTER_ISSUES = 30;
export const GITHUB_TIMEOUT_MS = 10_000;

// ---------- Repo names and handoff links ----------

const SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;
const validSegment = (s: string) => SEGMENT.test(s) && !/^\.+$/.test(s);

export function parseRepoLocation(location: string): { owner: string; name: string } | null {
  const parts = location.split("/");
  if (parts.length !== 2 || !validSegment(parts[0]) || !validSegment(parts[1])) return null;
  return { owner: parts[0], name: parts[1] };
}

function repoPath(owner: string, name: string): string {
  if (!validSegment(owner) || !validSegment(name)) throw new ContributionError("invalid", "Invalid repository name");
  return `${owner}/${name}`;
}

export const codespacesUrl = (owner: string, name: string) => `https://codespaces.new/${repoPath(owner, name)}`;
export const githubDevUrl = (owner: string, name: string) => `https://github.dev/${repoPath(owner, name)}`;

// Accepts https://github.com/{owner}/{name}/pull/{n}, optionally followed by / ? or #.
export function parsePullUrl(url: string): { owner: string; name: string; number: number } | null {
  const m = url.trim().match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d{1,9})(?:[/?#].*)?$/);
  if (!m || !validSegment(m[1]) || !validSegment(m[2])) return null;
  return { owner: m[1], name: m[2], number: Number(m[3]) };
}

// ---------- GitHub access with the contributor's token ----------

function githubToken(user: ContributionUser): string {
  if (!user.githubTokenEnc) throw new ContributionError("github_not_connected", "Connect your GitHub account to continue.");
  try {
    return decrypt(user.githubTokenEnc);
  } catch (e) {
    console.error("[contributions] stored GitHub token could not be decrypted:", e instanceof Error ? e.name : "unknown");
    throw new ContributionError("github_not_connected", "Reconnect your GitHub account to continue.");
  }
}

function gh(token: string, path: string): Promise<Response> {
  return fetchWithRetry(
    `https://api.github.com${path}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "brainwhite", "X-GitHub-Api-Version": "2022-11-28" },
      cache: "no-store",
    },
    // A fresh 10 s timeout per attempt, so one hung GitHub connection cannot hold a request or cron run open.
    { maxWaitMs: 5_000, fetchImpl: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) }) },
  );
}

function githubFailure(res: Response): ContributionError {
  if (res.status === 401) return new ContributionError("github_not_connected", "Your GitHub connection expired. Reconnect GitHub.");
  if (res.status === 404) return new ContributionError("not_found", "Not found on GitHub");
  if (res.status === 403 || res.status === 429) return new ContributionError("github_unavailable", "GitHub rate limit reached. Try again later.");
  return new ContributionError("github_unavailable", "GitHub is not responding. Try again later.");
}

const labelSchema = z.union([z.string(), z.object({ name: z.string().optional() })]);
const issueSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  state: z.string(),
  updated_at: z.string(),
  labels: z.array(labelSchema).default([]),
  pull_request: z.unknown().optional(),
});
const pullSchema = z.object({ state: z.string(), merged_at: z.string().nullable().optional(), user: z.object({ login: z.string() }).nullable() });

export function prStatus(pr: { state: string; merged_at?: string | null }): ContributionStatus {
  if (pr.merged_at) return "MERGED";
  return pr.state === "closed" ? "CLOSED" : "PR_OPENED";
}

async function readableRepo(client: DbClient, user: ContributionUser | null, repoId: string) {
  if (!user || !(await canReadPublicRepo(client, user, repoId))) throw new ContributionError("not_found", "Repository not found");
  const repo = await client.repository.findUniqueOrThrow({ where: { id: repoId }, select: { source: true, location: true } });
  const loc = repo.source === "github" ? parseRepoLocation(repo.location) : null;
  if (!loc) throw new ContributionError("not_found", "Repository not found");
  return { ...loc, me: user };
}

// ---------- Issue picker ----------

export async function listStarterIssues(client: DbClient, user: ContributionUser | null, repoId: string): Promise<StarterIssue[]> {
  const { owner, name, me } = await readableRepo(client, user, repoId);
  const token = githubToken(me);
  const found = new Map<number, StarterIssue>();
  // GitHub ANDs comma-separated labels, so each label is its own request; results are merged and de-duplicated.
  for (const label of STARTER_LABELS) {
    const qs = new URLSearchParams({ state: "open", labels: label, sort: "updated", direction: "desc", per_page: String(MAX_STARTER_ISSUES) });
    const res = await gh(token, `/repos/${owner}/${name}/issues?${qs}`);
    if (!res.ok) throw githubFailure(res);
    const parsed = z.array(issueSchema).safeParse(await res.json());
    if (!parsed.success) throw new ContributionError("github_unavailable", "GitHub returned an unexpected response.");
    for (const i of parsed.data) {
      if (i.pull_request !== undefined || i.state !== "open" || found.has(i.number)) continue;
      found.set(i.number, {
        number: i.number,
        title: i.title.slice(0, 300),
        url: `https://github.com/${owner}/${name}/issues/${i.number}`,
        labels: i.labels.map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean),
        updatedAt: i.updated_at,
      });
    }
  }
  return [...found.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_STARTER_ISSUES);
}

// ---------- Contribution lifecycle ----------

const issueNumberSchema = z.coerce.number().int().positive().max(999_999_999);

// Idempotent: starting the same issue twice returns the existing contribution unchanged.
export async function startContribution(client: DbClient, user: ContributionUser | null, repoId: string, issueNumber: unknown): Promise<Contribution> {
  const n = issueNumberSchema.safeParse(issueNumber);
  if (!n.success) throw new ContributionError("invalid", "Invalid issue number");
  const { owner, name, me } = await readableRepo(client, user, repoId);
  const res = await gh(githubToken(me), `/repos/${owner}/${name}/issues/${n.data}`);
  if (res.status === 404) throw new ContributionError("not_found", "Issue not found");
  if (!res.ok) throw githubFailure(res);
  const issue = issueSchema.safeParse(await res.json());
  if (!issue.success) throw new ContributionError("github_unavailable", "GitHub returned an unexpected response.");
  if (issue.data.pull_request !== undefined) throw new ContributionError("invalid", "That number is a pull request, not an issue");
  if (issue.data.state !== "open") throw new ContributionError("invalid", "This issue is closed");

  const key = { userId_repoId_issueNumber: { userId: me.id, repoId, issueNumber: n.data } };
  try {
    return await client.contribution.upsert({
      where: key,
      create: { userId: me.id, repoId, issueNumber: n.data, issueTitle: issue.data.title.slice(0, 300) },
      update: {},
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    return client.contribution.findUniqueOrThrow({ where: key });
  }
}

// The caller's own contribution on a repo they can still read; anything else is "not found".
async function ownContribution(client: DbClient, user: ContributionUser | null, id: string): Promise<Contribution> {
  const c = user && id ? await client.contribution.findFirst({ where: { id, userId: user.id } }) : null;
  if (!c || !(await canReadPublicRepo(client, user, c.repoId))) throw new ContributionError("not_found", "Contribution not found");
  return c;
}

// Only moves EXPLORING forward; a contribution that already has a PR keeps its status.
export async function markSandboxOpened(client: DbClient, user: ContributionUser | null, id: string): Promise<Contribution> {
  const c = await ownContribution(client, user, id);
  await client.contribution.updateMany({ where: { id: c.id, userId: c.userId, status: "EXPLORING" }, data: { status: "SANDBOX_OPENED" } });
  return client.contribution.findUniqueOrThrow({ where: { id: c.id } });
}

export async function linkContributionPr(client: DbClient, user: ContributionUser | null, id: string, prUrl: unknown): Promise<Contribution> {
  const raw = z.string().trim().min(1).max(300).safeParse(prUrl);
  const pull = raw.success ? parsePullUrl(raw.data) : null;
  if (!pull) throw new ContributionError("invalid", "Enter a pull request URL like https://github.com/owner/repo/pull/12");
  const c = await ownContribution(client, user, id);
  const { owner, name, me } = await readableRepo(client, user, c.repoId);
  if (pull.owner.toLowerCase() !== owner.toLowerCase() || pull.name.toLowerCase() !== name.toLowerCase()) {
    throw new ContributionError("invalid", `That pull request is not on ${owner}/${name}`);
  }
  const res = await gh(githubToken(me), `/repos/${owner}/${name}/pulls/${pull.number}`);
  if (res.status === 404) throw new ContributionError("invalid", "Pull request not found");
  if (!res.ok) throw githubFailure(res);
  const pr = pullSchema.safeParse(await res.json());
  if (!pr.success) throw new ContributionError("github_unavailable", "GitHub returned an unexpected response.");
  // Keeps the "opened a PR" metric honest: only the contributor's own PR counts.
  if (!me.githubUsername || pr.data.user?.login.toLowerCase() !== me.githubUsername.toLowerCase()) {
    throw new ContributionError("invalid", "You can only link a pull request you opened");
  }
  return client.contribution.update({
    where: { id: c.id },
    data: { prUrl: `https://github.com/${owner}/${name}/pull/${pull.number}`, prNumber: pull.number, status: prStatus(pr.data) },
  });
}

// ---------- PR status polling (for a cron route; not scheduled yet) ----------

export type RefreshResult = { checked: number; changed: number; failed: number; hasMore: boolean };

// Polls PR_OPENED contributions last touched before `staleBefore`, oldest first, one batch per call. Every row
// checked is touched (updatedAt = now), including failures, so repeated calls with the same staleBefore page
// through the backlog without revisiting a row; a cron run loops while hasMore is true.
export async function refreshContributionStatuses(
  client: DbClient,
  opts: { staleBefore?: Date; batchSize?: number } = {},
): Promise<RefreshResult> {
  // Off with the flag, like every other OSS path; only shared public repos are ever polled.
  if (!isOssModeEnabled()) return { checked: 0, changed: 0, failed: 0, hasMore: false };
  const system = await client.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG }, select: { id: true, kind: true } });
  if (!system || system.kind !== "SYSTEM") return { checked: 0, changed: 0, failed: 0, hasMore: false };
  const take = Math.min(Math.max(Math.trunc(opts.batchSize ?? 50), 1), 100);
  const rows = await client.contribution.findMany({
    where: {
      status: "PR_OPENED", prNumber: { not: null }, updatedAt: { lt: opts.staleBefore ?? new Date() },
      repo: { visibility: "PUBLIC_SHARED", orgId: system.id },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take,
    include: { user: { select: { id: true, status: true, githubUsername: true, githubTokenEnc: true } }, repo: { select: { location: true } } },
  });
  const result: RefreshResult = { checked: rows.length, changed: 0, failed: 0, hasMore: rows.length === take };
  for (const c of rows) {
    let next: ContributionStatus | null = null;
    try {
      const loc = parseRepoLocation(c.repo.location);
      if (c.user.status !== "ACTIVE" || !loc) throw new ContributionError("not_found", "skipped");
      const res = await gh(githubToken(c.user), `/repos/${loc.owner}/${loc.name}/pulls/${c.prNumber}`);
      if (!res.ok) throw githubFailure(res);
      const pr = pullSchema.safeParse(await res.json());
      if (!pr.success) throw new ContributionError("github_unavailable", "unexpected response");
      next = prStatus(pr.data);
    } catch (e) {
      result.failed++;
      console.error("[contributions] PR status refresh failed:", c.id, e instanceof ContributionError ? e.code : e instanceof Error ? e.name : "unknown");
    }
    if (next && next !== "PR_OPENED") {
      // Conditional so a concurrent re-link is never overwritten.
      const { count } = await client.contribution.updateMany({ where: { id: c.id, status: "PR_OPENED" }, data: { status: next } });
      result.changed += count;
    } else {
      await client.contribution.updateMany({ where: { id: c.id, status: "PR_OPENED" }, data: { updatedAt: new Date() } });
    }
  }
  return result;
}

// ---------- Devcontainer check (cached per request) ----------

const devcontainerLookup = cache(async (owner: string, name: string, tokenEnc: string): Promise<boolean | null> => {
  let token: string;
  try {
    token = decrypt(tokenEnc);
  } catch (e) {
    console.error("[contributions] stored GitHub token could not be decrypted:", e instanceof Error ? e.name : "unknown");
    return null; // unknown: the page shows the Codespaces link without a claim either way
  }
  const res = await gh(token, `/repos/${repoPath(owner, name)}/contents/.devcontainer/devcontainer.json`);
  await res.body?.cancel().catch(() => undefined);
  if (res.ok) return true;
  return res.status === 404 ? false : null;
});

// true = devcontainer present, false = absent, null = could not check (no token, GitHub error).
export async function hasDevcontainer(owner: string, name: string, user: ContributionUser): Promise<boolean | null> {
  if (!user.githubTokenEnc) return null;
  return devcontainerLookup(owner, name, user.githubTokenEnc);
}
