import { z } from "zod";
import { db } from "../db";
import { notify } from "../mailer";
import { audit } from "../audit";
import { setTaskStatus } from "./github";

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
export type LinkPrResult = { ok: true; number: number } | { ok: false; error: string };

// A candidate tells Brainwhite "I opened this PR" when webhooks are not set up. Mirrors the webhook:
// the PR row is attached to the task assignment and the status moves to IN_REVIEW (or CHANGES_REQUESTED
// when the PR already had review rounds). No score is computed: there is no PR content to score yet.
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

  const existing = await db.pullRequest.findFirst({
    where: { repoFullName: { equals: repoPath, mode: "insensitive" }, number: pr.number },
  });
  if (existing) {
    const mine = existing.orgId === me.orgId && (!existing.authorUserId || existing.authorUserId === me.id);
    if (!mine || (existing.taskAssignmentId && existing.taskAssignmentId !== ta.id)) {
      return { ok: false, error: "This pull request is already linked to another task" };
    }
  }

  const row = existing
    ? await db.pullRequest.update({ where: { id: existing.id }, data: { taskAssignmentId: ta.id, authorUserId: me.id } })
    : await db.pullRequest.create({
        data: { orgId: me.orgId, repoFullName: repoPath, number: pr.number, authorUserId: me.id, taskAssignmentId: ta.id, title: ta.task.title, branch: "" },
      });

  if (row.state === "open") {
    await setTaskStatus(ta.id, row.reviewRounds > 0 ? "CHANGES_REQUESTED" : "IN_REVIEW", `PR #${row.number} linked by candidate`);
  }
  await audit(me.orgId, me.id, "task.pr-linked", `${ta.id}:${repoPath}#${pr.number}`);
  if (ta.assignment.mentorId) {
    await notify(ta.assignment.mentorId, "Pull request ready for review", `${me.name} linked PR #${pr.number} for "${ta.task.title}": https://github.com/${repoPath}/pull/${pr.number}`);
  }
  return { ok: true, number: pr.number };
}
