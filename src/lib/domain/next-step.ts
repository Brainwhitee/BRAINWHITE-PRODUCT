import { db, type DbClient } from "../db";

// One clear next action for a learner, derived only from stored rows (L2-16).
// Priority: a blocked task, then requested changes, then the next unread mandatory lesson, then an open task,
// then a pull request waiting for review. Nothing here is estimated or invented.

export type NextStepMentor = { name: string; email: string } | null;

export type NextStepTask = {
  taskAssignmentId: string;
  title: string;
  status: string;
  dueAt: Date;
  issueUrl: string | null;
  blockedReason: string | null;
  blockedSince: Date | null;
  pr: { number: number; repoFullName: string; state: string } | null;
};

export type NextStepAction =
  | { kind: "blocked"; task: NextStepTask }
  | { kind: "changes"; task: NextStepTask }
  | { kind: "lesson"; itemId: string; itemTitle: string; sectionTitle: string; started: boolean }
  | { kind: "task"; task: NextStepTask }
  | { kind: "review"; task: NextStepTask }
  | { kind: "done" };

export type NextStep =
  | { kind: "none" }
  | {
      kind: "assignment";
      assignmentId: string;
      pathTitle: string;
      lessonsCompleted: number;
      lessonsTotal: number;
      openTasks: number;
      mentor: NextStepMentor;
      action: NextStepAction;
      otherAssignments: number;
    };

const MAX_ASSIGNMENTS = 20;

export async function getLearnerNextStep(user: { id: string; orgId: string }, client: DbClient = db): Promise<NextStep> {
  const assignments = await client.assignment.findMany({
    where: { userId: user.id, orgId: user.orgId },
    orderBy: { startDate: "desc" },
    take: MAX_ASSIGNMENTS,
    include: {
      path: {
        select: {
          title: true,
          sections: {
            orderBy: { order: "asc" },
            select: { title: true, items: { orderBy: { order: "asc" }, select: { id: true, title: true, mandatory: true } } },
          },
        },
      },
      progress: { where: { type: "COMPLETED" }, select: { itemId: true } },
      tasks: {
        orderBy: { dueAt: "asc" },
        include: {
          task: { select: { title: true, issueUrl: true } },
          prs: { orderBy: { openedAt: "desc" }, take: 1, select: { number: true, repoFullName: true, state: true } },
        },
      },
    },
  });
  if (assignments.length === 0) return { kind: "none" };

  const evaluated = assignments.map((a) => {
    const done = new Set(a.progress.map((p) => p.itemId));
    const mandatory = a.path.sections.flatMap((s) => s.items.filter((i) => i.mandatory).map((i) => ({ ...i, sectionTitle: s.title })));
    const tasks: NextStepTask[] = a.tasks.map((t) => ({
      taskAssignmentId: t.id,
      title: t.task.title,
      status: t.status,
      dueAt: t.dueAt,
      issueUrl: t.task.issueUrl,
      blockedReason: t.blockedReason,
      blockedSince: t.blockedSince,
      pr: t.prs[0] ?? null,
    }));
    const open = tasks.filter((t) => t.status !== "DONE");
    const nextLesson = mandatory.find((i) => !done.has(i.id));

    let action: NextStepAction;
    const blocked = open.find((t) => t.status === "BLOCKED");
    const changes = open.find((t) => t.status === "CHANGES_REQUESTED");
    const todo = open.find((t) => t.status === "NOT_STARTED" || t.status === "IN_PROGRESS");
    const review = open.find((t) => t.status === "IN_REVIEW");
    if (blocked) action = { kind: "blocked", task: blocked };
    else if (changes) action = { kind: "changes", task: changes };
    else if (nextLesson)
      action = { kind: "lesson", itemId: nextLesson.id, itemTitle: nextLesson.title, sectionTitle: nextLesson.sectionTitle, started: done.size > 0 };
    else if (todo) action = { kind: "task", task: todo };
    else if (review) action = { kind: "review", task: review };
    else action = { kind: "done" };

    return {
      a,
      action,
      lessonsCompleted: mandatory.filter((i) => done.has(i.id)).length,
      lessonsTotal: mandatory.length,
      openTasks: open.length,
    };
  });

  // The newest assignment that still needs something; otherwise the newest one (all done).
  const chosen = evaluated.find((e) => e.action.kind !== "done") ?? evaluated[0];
  const mentorRow = chosen.a.mentorId
    ? await client.user.findFirst({
        where: { id: chosen.a.mentorId, orgId: user.orgId, status: "ACTIVE" },
        select: { name: true, email: true },
      })
    : null;

  return {
    kind: "assignment",
    assignmentId: chosen.a.id,
    pathTitle: chosen.a.path.title,
    lessonsCompleted: chosen.lessonsCompleted,
    lessonsTotal: chosen.lessonsTotal,
    openTasks: chosen.openTasks,
    mentor: mentorRow,
    action: chosen.action,
    otherAssignments: assignments.length - 1,
  };
}
