"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { setTaskStatus, processGithubEvent } from "@/lib/domain/github";
import { createIssueForTask, parseIssueUrl } from "@/lib/domain/issues";
import { orgMentorOrNull, orgRepoOrNull, orgReviewerOrNull } from "@/lib/domain/org-refs";
import { linkPullRequest } from "@/lib/domain/pr-link";
import { notify } from "@/lib/mailer";
import { assignTaskToCandidate, type AssignTaskResult } from "@/lib/domain/assign";
import { Prisma } from "@prisma/client";
import type { FormState } from "../actions";

const DAY = 86400_000;

export async function createTask(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("paths:manage");
  const p = z.object({
    title: z.string().min(3), description: z.string().optional(), pathId: z.string().max(64).optional(), repoId: z.string().max(64).optional(),
    deadlineDay: z.coerce.number().int().min(1).max(365), difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
    estHours: z.coerce.number().int().min(1).max(200), acceptance: z.string().optional(), issueUrl: z.string().max(300).optional(),
    reviewerId: z.string().max(64).optional(),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Check the title, deadline day and hours" };
  const d = p.data;
  const pathId = d.pathId || null;
  if (pathId && !(await db.learningPath.findFirst({ where: { id: pathId, orgId: me.orgId } }))) return { error: "Unknown path" };
  const repoId = d.repoId || null;
  if (repoId && !(await orgRepoOrNull(me.orgId, repoId))) return { error: "Unknown repository" };
  const reviewerId = d.reviewerId || null;
  if (reviewerId && !(await orgReviewerOrNull(me.orgId, reviewerId))) return { error: "Invalid reviewer" };
  const linked = d.issueUrl ? parseIssueUrl(d.issueUrl) : null;
  if (d.issueUrl && !linked) return { error: "Enter a GitHub issue URL like https://github.com/owner/repo/issues/12" };
  const acceptance = (d.acceptance ?? "").split("\n").map((s) => s.trim()).filter(Boolean);

  let issue: { number: number | null; url: string | null } = { number: null, url: null };
  if (linked) issue = { number: linked.number, url: linked.url };
  else if (fd.get("createIssue") === "on") {
    const created = await createIssueForTask(me.orgId, repoId, d.title, `${d.description ?? ""}\n\n${acceptance.map((a) => `- [ ] ${a}`).join("\n")}`);
    if (!created.ok) return { error: created.error };
    issue = { number: created.number, url: created.url };
  }

  const task = await db.task.create({
    data: {
      orgId: me.orgId, pathId, title: d.title, description: d.description ?? "", repoId,
      acceptance: JSON.stringify(acceptance), deadlineDay: d.deadlineDay, difficulty: d.difficulty, estHours: d.estHours,
      reviewerId, issueNumber: issue.number, issueUrl: issue.url,
    },
  });
  // existing assignments of this path get the task immediately
  if (pathId) {
    for (const a of await db.assignment.findMany({ where: { pathId, status: "ACTIVE" } }))
      await db.taskAssignment.create({ data: { assignmentId: a.id, taskId: task.id, dueAt: new Date(a.startDate.getTime() + d.deadlineDay * DAY) } });
  }
  await audit(me.orgId, me.id, "task.created", task.id);
  revalidatePath("/tasks");
  return {
    success: true,
    message: issue.number ? `Task "${task.title}" created and linked to issue #${issue.number}.` : `Task "${task.title}" created.`,
  };
}

export async function setBlocked(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requireUser();
  const ta = await db.taskAssignment.findFirst({ where: { id: String(fd.get("id")), assignment: { userId: me.id, orgId: me.orgId } }, include: { assignment: true, task: true } });
  if (!ta) return { error: "Task not found" };
  let message: string;
  if (ta.status === "BLOCKED") {
    await setTaskStatus(ta.id, "IN_PROGRESS", "Unblocked");
    message = "Marked as unblocked.";
  } else {
    const reason = String(fd.get("reason") ?? "").slice(0, 500) || "Blocked";
    await db.taskAssignment.update({ where: { id: ta.id }, data: { blockedReason: reason } });
    await setTaskStatus(ta.id, "BLOCKED", reason);
    const mentor = await orgMentorOrNull(ta.assignment.orgId, ta.assignment.mentorId);
    if (mentor) await notify(mentor.id, "Help requested", `${me.name} is blocked on "${ta.task.title}": ${reason}`);
    message = mentor ? "Flagged as blocked. Your mentor has been notified." : "Flagged as blocked.";
  }
  revalidatePath(`/tasks/${ta.id}`);
  return { success: true, message };
}

export async function assignTask(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("paths:manage");
  const p = z.object({ taskId: z.string().min(1).max(64), assignmentId: z.string().min(1).max(64) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Choose a person to assign" };
  let r: AssignTaskResult;
  try {
    r = await assignTaskToCandidate({ orgId: me.orgId, ...p.data });
  } catch (e) {
    // Serializable conflict: a concurrent request touched the same rows. Nothing was written.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") return { error: "Another change was saved at the same time. Try again." };
    throw e;
  }
  if (!r.ok) {
    if (r.error === "ALREADY_ASSIGNED") return { error: "This person already has this task" };
    return { error: r.error === "TASK_NOT_FOUND" ? "Unknown task" : "Choose an active candidate from your organisation" };
  }
  await audit(me.orgId, me.id, "task.assigned", `${p.data.taskId}:${r.userId}`);
  revalidatePath("/tasks");
  return { success: true, message: "Task assigned" };
}

export async function linkMyPullRequest(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requireUser();
  const r = await linkPullRequest(me, { id: fd.get("id"), url: fd.get("url") });
  if (!r.ok) return { error: r.error };
  revalidatePath(`/tasks/${String(fd.get("id"))}`);
  return { message: `Linked PR #${r.number}.` };
}

export async function reviewTask(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("members:view");
  if (!can(me.role, "paths:manage") && me.role !== "MENTOR") return { error: "Only managers and mentors can review tasks" };
  const ta = await db.taskAssignment.findFirst({ where: { id: String(fd.get("id")), assignment: { orgId: me.orgId } } });
  const verdict = fd.get("verdict") === "approve" ? "DONE" : "CHANGES_REQUESTED";
  if (!ta) return { error: "Task not found" };
  await setTaskStatus(ta.id, verdict, `Manual review by ${me.name}: ${String(fd.get("comment") ?? "")}`);
  await audit(me.orgId, me.id, "task.reviewed", `${ta.id}:${verdict}`);
  revalidatePath(`/tasks/${ta.id}`);
  return { success: true, message: verdict === "DONE" ? "Task approved." : "Changes requested." };
}

export async function overridePrScore(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const v = Number(fd.get("score"));
  if (!Number.isFinite(v) || v < 0 || v > 100) return;
  await db.pullRequest.updateMany({ where: { id: String(fd.get("id")), orgId: me.orgId }, data: { scoreOverride: Math.round(v) } });
  await audit(me.orgId, me.id, "pr.score-overridden", String(fd.get("id")));
  revalidatePath("/tasks");
}

// ---- Dev simulator: fires GitHub-shaped events through the same processor as the real webhook ----
export async function simulateEvent(fd: FormData) {
  const me = await requirePermission("paths:manage");
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_SIMULATOR !== "true") return;
  const ta = await db.taskAssignment.findFirst({
    where: { id: String(fd.get("id")), assignment: { orgId: me.orgId } },
    include: { assignment: { include: { } }, task: true, prs: true },
  });
  if (!ta) return;
  const user = await db.user.findUniqueOrThrow({ where: { id: ta.assignment.userId } });
  const repo = ta.task.repoId ? await db.repository.findUnique({ where: { id: ta.task.repoId } }) : await db.repository.findFirst({ where: { orgId: me.orgId } });
  const full = repo?.location.includes("/") && !/[\\:]/.test(repo.location) ? repo.location : "acme/demo-app";
  const kind = String(fd.get("kind"));
  const login = user.githubUsername ?? "candidate";
  const prNo = ta.prs[0]?.number ?? 1000 + Math.floor(Math.random() * 8000);
  const good = fd.get("quality") !== "poor";
  const pr = (extra: object, action: string) => ({
    action,
    repository: { full_name: full },
    sender: { login },
    pull_request: {
      number: prNo, title: ta.task.title, user: { login }, state: "open", merged: false, mergeable_state: "clean",
      body: good ? `Closes #${ta.task.issueNumber ?? 0}\n\nWhat: implements the task. Why: part of onboarding. How to test: run the unit tests and try the flow manually in the UI.` : "done",
      head: { ref: `task-${ta.task.issueNumber ?? 0}-work` }, additions: good ? 120 : 900, deletions: good ? 20 : 100, ...extra,
    },
    brainwhite_extra: good
      ? { files: ["src/feature.ts", "src/feature.test.ts"], commits: ["Add validation for the new endpoint", "Cover edge cases with tests"] }
      : { files: ["src/feature.ts"], commits: ["wip", "fix"] },
  });
  const run = (event: string, payload: object) => processGithubEvent(me.orgId, event, payload);

  if (kind === "push") await run("push", { ref: "refs/heads/task-work", repository: { full_name: full }, pusher: { name: login }, commits: [{ message: "Start work on the task" }] });
  if (kind === "open") await run("pull_request", pr({}, "opened"));
  if (kind === "ci_pass") await run("check_run", { repository: { full_name: full }, check_run: { conclusion: "success", pull_requests: [{ number: prNo }] } });
  if (kind === "ci_fail") await run("check_run", { repository: { full_name: full }, check_run: { conclusion: "failure", pull_requests: [{ number: prNo }] } });
  if (kind === "changes") await run("pull_request_review", { repository: { full_name: full }, pull_request: { number: prNo }, review: { state: "changes_requested", user: { login: "reviewer" } } });
  if (kind === "conflict") await run("pull_request", pr({ mergeable_state: "dirty" }, "synchronize"));
  if (kind === "resolve") await run("pull_request", pr({ mergeable_state: "clean" }, "synchronize"));
  if (kind === "merge") await run("pull_request", pr({ state: "closed", merged: true, merged_at: new Date().toISOString() }, "closed"));
  revalidatePath(`/tasks/${ta.id}`);
}
