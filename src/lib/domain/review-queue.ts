import { db } from "@/lib/db";

// Read-only queries behind /review: the signed-in staff member's own learners and the task
// assignments waiting for their review. Every query is scoped by orgId and capped, and each list
// is built from a fixed number of queries (no per-row lookups).

export const REVIEW_QUEUE_LIMIT = 50;

export type MyLearner = {
  assignmentId: string;
  userId: string;
  name: string;
  pathTitle: string;
  startDate: Date;
  completedItems: number;
  totalItems: number;
  /** Mandatory items completed, as a percentage (same rule as metrics.completionPct). Null when the path has none. */
  progressPct: number | null;
};

export type ReviewItem = {
  taskAssignmentId: string;
  taskTitle: string;
  learnerName: string;
  dueAt: Date;
  pr: { number: number; title: string; url: string } | null;
};

export type Page<T> = { rows: T[]; hasMore: boolean };

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);

async function namesFor(orgId: string, ids: string[]) {
  const users = await db.user.findMany({ where: { orgId, id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Active assignments in this org where the given user is the mentor. */
export async function listMyLearners(orgId: string, mentorId: string, limit = REVIEW_QUEUE_LIMIT): Promise<Page<MyLearner>> {
  const found = await db.assignment.findMany({
    where: { orgId, mentorId, status: "ACTIVE" },
    select: { id: true, userId: true, pathId: true, startDate: true, path: { select: { title: true } } },
    orderBy: [{ startDate: "desc" }, { id: "asc" }],
    take: limit + 1,
  });
  const assignments = found.slice(0, limit);
  if (assignments.length === 0) return { rows: [], hasMore: false };

  const pathIds = [...new Set(assignments.map((a) => a.pathId))];
  const [names, items, completed] = await Promise.all([
    namesFor(orgId, assignments.map((a) => a.userId)),
    db.pathItem.findMany({
      where: { mandatory: true, section: { pathId: { in: pathIds }, path: { orgId } } },
      select: { section: { select: { pathId: true } } },
    }),
    db.progressEvent.findMany({
      where: { assignmentId: { in: assignments.map((a) => a.id) }, type: "COMPLETED", item: { mandatory: true } },
      select: { assignmentId: true, itemId: true },
      distinct: ["assignmentId", "itemId"],
    }),
  ]);

  const totalByPath = new Map<string, number>();
  for (const i of items) totalByPath.set(i.section.pathId, (totalByPath.get(i.section.pathId) ?? 0) + 1);
  const doneByAssignment = new Map<string, number>();
  for (const c of completed) doneByAssignment.set(c.assignmentId, (doneByAssignment.get(c.assignmentId) ?? 0) + 1);

  return {
    hasMore: found.length > limit,
    rows: assignments.map((a) => {
      const totalItems = totalByPath.get(a.pathId) ?? 0;
      const completedItems = doneByAssignment.get(a.id) ?? 0;
      return {
        assignmentId: a.id,
        userId: a.userId,
        name: names.get(a.userId) ?? "Unknown member",
        pathTitle: a.path.title,
        startDate: a.startDate,
        completedItems,
        totalItems,
        progressPct: pct(completedItems, totalItems),
      };
    }),
  };
}

/** Task assignments in review where the user is the task's reviewer or the learner's mentor. */
export async function listWaitingForReview(orgId: string, userId: string, limit = REVIEW_QUEUE_LIMIT): Promise<Page<ReviewItem>> {
  const found = await db.taskAssignment.findMany({
    where: {
      status: "IN_REVIEW",
      assignment: { orgId },
      task: { orgId },
      OR: [{ task: { reviewerId: userId } }, { assignment: { mentorId: userId } }],
    },
    select: {
      id: true,
      dueAt: true,
      task: { select: { title: true } },
      assignment: { select: { userId: true } },
      prs: {
        where: { orgId, state: "open" },
        select: { number: true, title: true, repoFullName: true },
        orderBy: { openedAt: "desc" },
        take: 1,
      },
    },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take: limit + 1,
  });
  const tasks = found.slice(0, limit);
  const names = tasks.length ? await namesFor(orgId, tasks.map((t) => t.assignment.userId)) : new Map<string, string>();

  return {
    hasMore: found.length > limit,
    rows: tasks.map((t) => {
      const pr = t.prs[0];
      return {
        taskAssignmentId: t.id,
        taskTitle: t.task.title,
        learnerName: names.get(t.assignment.userId) ?? "Unknown member",
        dueAt: t.dueAt,
        pr: pr ? { number: pr.number, title: pr.title, url: `https://github.com/${pr.repoFullName}/pull/${pr.number}` } : null,
      };
    }),
  };
}
