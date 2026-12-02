import { z } from "zod";
import { db } from "../db";
import { notify } from "../mailer";
import { audit } from "../audit";
import { setTaskStatus } from "./github";
import { getOrgGithubToken, GITHUB_FETCH_TIMEOUT_MS } from "./github-app";

// GitHub owner/repo names: letters, digits, "-", "_" and "."; never only dots.
const NAME = /^[\w.-]+$/;
const isName = (s: string) => NAME.test(s) && !/^\.+$/.test(s);

// Accepts only https://github.com/<owner>/<repo>/pull/<n> (optionally followed by /files, ?query or #hash).
export function parsePullUrl(url: string) {
  const m = url.trim().match(/^https:\/\/(?:www\.)?github\.com\/([^/?#]+)\/([^/?#]+)\/pull\/(\d+)(?:[/?#].*)?$/i);
  if (!m || !isName(m[1]) || !isName(m[2])) return null;
  const number = Number(m[3]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { repo: `${m[1]}/${m[2]}`, number };
}

// "owner/name" for a GitHub-sourced repository, otherwise null (local folders have no GitHub home).
export function githubRepoPath(repo: { source: string; location: string } | null | undefined) {
  if (!repo || repo.source !== "github") return null;
  const [owner, name, ...rest] = repo.location.split("/");
  return rest.length === 0 && owner && name && isName(owner) && isName(name) ? `${owner}/${name}` : null;
}

// Suggested working branch. "task-<n>-" lets the webhook auto-link pushes and PRs to this task.
export function suggestedBranch(task: { title: string; issueNumber: number | null }) {
  const slug = task.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "work";
  return task.issueNumber ? `task-${task.issueNumber}-${slug}` : `task-${slug}`;
}

export const linkPrInput = z.object({
  id: z.string().min(1).max(64),
  url: z.string().trim().min(1, "Paste the pull request URL").max(300).refine((u) => parsePullUrl(u) !== null, {
    message: "Enter a GitHub pull request URL like https://github.com/owner/repo/pull/12",
  }),
});

type Caller = { id: string; orgId: string; name: string };
export type LinkPrResult = { ok: true; number: number; verified: boolean } | { ok: false; error: string };

type PrCheck =
  | { kind: "verified"; state: "open" | "closed" | "merged"; title: string; branch: string }
  | { kind: "unverifiable" }
  | { kind: "rejected"; error: string };

// Asks GitHub, with the org's own connection, whether the PR exists and was opened by the candidate's linked GitHub
// account. "unverifiable" means GitHub cannot be asked (org not connected, or the candidate has no linked account).
async function checkPrOnGithub(orgId: string, repoPath: string, number: number, githubUsername: string | null): Promise<PrCheck> {
  if (!githubUsername) return { kind: "unverifiable" };
  const org = await db.organisation.findUnique({ where: { id: orgId }, select: { githubInstallationId: true, githubTokenEnc: true } });
  if (!org?.githubInstallationId && !org?.githubTokenEnc) return { kind: "unverifiable" };
  // Only the org's own connection may vouch for a PR. On this base getOrgGithubToken can still fall back to the server
  // GITHUB_TOKEN (open PR fix/github-app-no-pat-fallback removes that), so a fallback result is not used.
  const token = await getOrgGithubToken(orgId);
  if (!token || token === process.env.GITHUB_TOKEN) return { kind: "unverifiable" };
  const notReachable = { kind: "rejected", error: "Could not check this pull request with GitHub. Try again in a minute." } as const;
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${repoPath}/pulls/${number}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "brainwhite" },
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    console.error("[pr-link] GitHub PR lookup failed", e instanceof Error ? e.name : "unknown error");
    return notReachable;
  }
  if (res.status === 404) return { kind: "rejected", error: `Pull request #${number} was not found in ${repoPath}` };
  if (!res.ok) {
    console.error("[pr-link] GitHub PR lookup returned", res.status);
    return notReachable;
  }
  const g = prResponse.safeParse(await res.json().catch(() => null));
  if (!g.success) return notReachable;
  if (g.data.user.login.toLowerCase() !== githubUsername.toLowerCase()) {
    return { kind: "rejected", error: `This pull request was not opened by your linked GitHub account (@${githubUsername})` };
  }
  const state = g.data.merged_at ? "merged" : g.data.state === "closed" ? "closed" : "open";
  return { kind: "verified", state, title: g.data.title.slice(0, 300), branch: g.data.head?.ref?.slice(0, 255) ?? "" };
}

const prResponse = z.object({
  user: z.object({ login: z.string().min(1) }),
  state: z.string(),
  merged_at: z.string().nullable().optional(),
  title: z.string(),
  head: z.object({ ref: z.string() }).nullish(),
});

// A candidate tells Brainwhite "I opened this PR" when webhooks are not set up.
// Verified (GitHub confirms the PR exists and its author is the candidate's linked GitHub account): mirrors the webhook,
// the PR row is attached to the task assignment and an open PR moves the task to IN_REVIEW (or CHANGES_REQUESTED after
// review rounds). Unverifiable (org GitHub not connected, or no linked GitHub account): the link is stored but the task
// status does not change; the pull_request webhook confirms it later, and only for the PR's real author.
// No score is computed: there is no PR content to score yet.
export async function linkPullRequest(me: Caller, input: unknown): Promise<LinkPrResult> {
  const p = linkPrInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input" };
  const pr = parsePullUrl(p.data.url)!;

  const ta = await db.taskAssignment.findFirst({
    where: { id: p.data.id, assignment: { orgId: me.orgId, userId: me.id } },
    include: { task: true, assignment: true },
  });
  if (!ta || ta.task.orgId !== me.orgId) return { ok: false, error: "Task not found" };
  if (ta.status === "DONE") return { ok: false, error: "This task is already done" };

  const repo = ta.task.repoId ? await db.repository.findFirst({ where: { id: ta.task.repoId, orgId: me.orgId } }) : null;
  const repoPath = githubRepoPath(repo);
  if (!repoPath) return { ok: false, error: "This task has no linked GitHub repository" };
  if (repoPath.toLowerCase() !== pr.repo.toLowerCase()) return { ok: false, error: `The pull request must be in ${repoPath}` };

  const user = await db.user.findFirst({ where: { id: me.id, orgId: me.orgId }, select: { githubUsername: true } });
  const check = await checkPrOnGithub(me.orgId, repoPath, pr.number, user?.githubUsername ?? null);
  if (check.kind === "rejected") return { ok: false, error: check.error };
  const verified = check.kind === "verified";

  const existing = await db.pullRequest.findFirst({
    where: { repoFullName: { equals: repoPath, mode: "insensitive" }, number: pr.number },
  });
  if (existing) {
    const otherTaskOfMine = existing.authorUserId === me.id && existing.taskAssignmentId && existing.taskAssignmentId !== ta.id;
    // GitHub's answer outranks an earlier unconfirmed claim by someone else in the org; without it, the first claim stands.
    const claimedByOther = existing.authorUserId !== null && existing.authorUserId !== me.id;
    if (existing.orgId !== me.orgId || otherTaskOfMine || (!verified && (claimedByOther || (existing.taskAssignmentId && existing.taskAssignmentId !== ta.id)))) {
      return { ok: false, error: "This pull request is already linked to another task" };
    }
  }
  const isNewLink = !existing || existing.taskAssignmentId !== ta.id;
  const fromGithub = check.kind === "verified" ? { state: check.state, title: check.title, branch: check.branch } : {};

  const row = existing
    ? await db.pullRequest.update({ where: { id: existing.id }, data: { taskAssignmentId: ta.id, authorUserId: me.id, ...fromGithub } })
    : await db.pullRequest.create({
        data: { orgId: me.orgId, repoFullName: repoPath, number: pr.number, authorUserId: me.id, taskAssignmentId: ta.id, title: ta.task.title, branch: "", ...fromGithub },
      });

  if (verified && row.state === "open") {
    await setTaskStatus(ta.id, row.reviewRounds > 0 ? "CHANGES_REQUESTED" : "IN_REVIEW", `PR #${row.number} linked by candidate`);
  }
  await audit(me.orgId, me.id, verified ? "task.pr-linked" : "task.pr-linked-unverified", `${ta.id}:${repoPath}#${pr.number}`);
  if (ta.assignment.mentorId && isNewLink) {
    const link = `https://github.com/${repoPath}/pull/${pr.number}`;
    await notify(
      ta.assignment.mentorId,
      verified ? "Pull request ready for review" : "Pull request linked, not yet confirmed",
      verified
        ? `${me.name} linked PR #${pr.number} for "${ta.task.title}": ${link}`
        : `${me.name} linked PR #${pr.number} for "${ta.task.title}". GitHub has not confirmed it yet: ${link}`
    );
  }
  return { ok: true, number: pr.number, verified };
}
