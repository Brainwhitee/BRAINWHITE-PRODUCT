import { db, type DbClient } from "../db";
import { notify, sendEmail } from "../mailer";
import { orgMentorOrNull } from "./org-refs";
import { appUrl } from "../config";

const DAY = 24 * 60 * 60 * 1000;

// Resolves relative deadlines ("Day N") from the candidate start date and creates the task board (ADM-13).
export async function createAssignment(opts: {
  orgId: string;
  userId: string;
  pathId: string;
  startDate: Date;
  mentorId?: string | null;
  assignerName: string;
  message?: string;
  client?: DbClient;
}) {
  const c = opts.client ?? db;
  const path = await c.learningPath.findFirst({ where: { id: opts.pathId, orgId: opts.orgId }, include: { tasks: true, org: true } });
  if (!path) throw new Error("Path not found in this organisation");
  const user = await c.user.findFirst({ where: { id: opts.userId, orgId: opts.orgId } });
  if (!user) throw new Error("User not found in this organisation");
  if (opts.mentorId && !(await orgMentorOrNull(opts.orgId, opts.mentorId, c))) throw new Error("Mentor must be an active mentor, manager or owner of this organisation");
  const existing = await c.assignment.findFirst({ where: { userId: opts.userId, pathId: opts.pathId, status: "ACTIVE" } });
  if (existing) return existing;

  const a = await c.assignment.create({
    data: {
      orgId: opts.orgId, userId: opts.userId, pathId: path.id, pathVersion: path.version,
      startDate: opts.startDate, mentorId: opts.mentorId ?? null,
    },
  });
  for (const t of path.tasks)
    await c.taskAssignment.create({
      data: { assignmentId: a.id, taskId: t.id, dueAt: new Date(opts.startDate.getTime() + t.deadlineDay * DAY) },
    });

  await sendEmail(
    opts.orgId, user.email, `New learning path: ${path.title}`,
    `${opts.assignerName} assigned you "${path.title}", starting ${opts.startDate.toDateString()}.\n${opts.message ?? ""}\n\nOpen: ${appUrl()}/learn`,
    { client: c },
  );
  await notify(user.id, "New learning path assigned", path.title, c);
  if (opts.mentorId) await notify(opts.mentorId, "You are mentoring a new joiner", `${user.name}: ${path.title}`, c);
  return a;
}

export async function assignmentProgress(assignmentId: string) {
  const a = await db.assignment.findUniqueOrThrow({
    where: { id: assignmentId },
    include: { path: { include: { sections: { include: { items: true } } } }, progress: true },
  });
  const items = a.path.sections.flatMap((s) => s.items);
  const mandatory = items.filter((i) => i.mandatory);
  const done = new Set(a.progress.filter((p) => p.type === "COMPLETED").map((p) => p.itemId));
  const total = mandatory.length;
  const completed = mandatory.filter((i) => done.has(i.id)).length;
  return { items, done, total, completed, pct: total ? Math.round((completed / total) * 100) : 0 };
}
