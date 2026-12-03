import Link from "next/link";
import { requireLearner } from "./access";
import { getLearnerNextStep, type NextStepAction, type NextStepTask } from "@/lib/domain/next-step";
import { Shell } from "@/components/Shell";

const fmt = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

function prLine(t: NextStepTask) {
  if (!t.pr) return "No pull request linked yet.";
  return `Pull request #${t.pr.number} in ${t.pr.repoFullName} is ${t.pr.state}.`;
}

function describe(action: NextStepAction, assignmentId: string) {
  switch (action.kind) {
    case "blocked":
      return {
        title: `Get unblocked on "${action.task.title}"`,
        body: `You flagged this task as blocked${action.task.blockedSince ? ` on ${fmt(action.task.blockedSince)}` : ""}: ${action.task.blockedReason ?? "no reason given"}. Talk to your mentor, then unblock the task when you can continue.`,
        href: `/tasks/${action.task.taskAssignmentId}`,
        cta: "Open task",
      };
    case "changes":
      return {
        title: `Address review comments on "${action.task.title}"`,
        body: `Changes were requested. ${prLine(action.task)} Push the fixes to the same branch.`,
        href: `/tasks/${action.task.taskAssignmentId}`,
        cta: "Open task",
      };
    case "lesson":
      return {
        title: action.itemTitle,
        body: `${action.started ? "Continue with" : "Start with"} this lesson in ${action.sectionTitle}.`,
        href: `/learn/${assignmentId}/${action.itemId}`,
        cta: action.started ? "Continue lesson" : "Start lesson",
      };
    case "task":
      return {
        title: `Work on "${action.task.title}"`,
        body: `Your lessons are done. This task is due ${fmt(action.task.dueAt)}. ${prLine(action.task)}`,
        href: `/tasks/${action.task.taskAssignmentId}`,
        cta: "Open task",
      };
    case "review":
      return {
        title: `"${action.task.title}" is waiting for review`,
        body: `${prLine(action.task)} Nothing to do until a reviewer responds.`,
        href: `/tasks/${action.task.taskAssignmentId}`,
        cta: "View task",
      };
    case "done":
      return {
        title: "Everything on this path is done",
        body: "All mandatory lessons are complete and no task is open.",
        href: `/learn/${assignmentId}`,
        cta: "Review the outline",
      };
  }
}

export default async function NextStepPage() {
  const me = await requireLearner();

  const step = await getLearnerNextStep(me);

  return (
    <Shell user={me}>
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950 dark:text-white">What to do next</h1>

        {step.kind === "none" ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500 dark:bg-transparent">
            No learning path has been assigned to you yet. Your manager assigns one, and your first step appears here.
          </div>
        ) : (
          (() => {
            const d = describe(step.action, step.assignmentId);
            return (
              <>
                <p className="mt-1 text-sm text-slate-500">
                  {step.pathTitle}: {step.lessonsCompleted} of {step.lessonsTotal} mandatory lessons completed
                  {step.openTasks > 0 ? `, ${step.openTasks} open task${step.openTasks === 1 ? "" : "s"}` : ""}.
                </p>

                <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-transparent">
                  <h2 className="text-lg font-semibold text-slate-950 dark:text-white">{d.title}</h2>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{d.body}</p>
                  <Link
                    href={d.href}
                    className="mt-5 inline-block w-full rounded-lg bg-slate-950 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-slate-800 sm:w-auto dark:bg-white dark:text-slate-950"
                  >
                    {d.cta}
                  </Link>
                </section>

                <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 text-sm dark:border-slate-800 dark:bg-transparent">
                  <h2 className="font-semibold text-slate-950 dark:text-white">Who can unblock you</h2>
                  {step.mentor ? (
                    <p className="mt-1 text-slate-600 dark:text-slate-300">
                      Your mentor for this path is {step.mentor.name},{" "}
                      <a className="underline" href={`mailto:${step.mentor.email}`}>
                        {step.mentor.email}
                      </a>
                      . To ask for help on a task, flag it as blocked on the task page.
                    </p>
                  ) : (
                    <p className="mt-1 text-slate-600 dark:text-slate-300">
                      No mentor is assigned to this path yet. Ask the manager who invited you.
                    </p>
                  )}
                </section>

                <p className="mt-4 text-sm text-slate-500">
                  <Link className="underline" href="/learn">
                    {step.otherAssignments > 0 ? `All your paths (${step.otherAssignments + 1})` : "My learning"}
                  </Link>
                  {" · "}
                  <Link className="underline" href={`/learn/${step.assignmentId}`}>
                    Outline
                  </Link>
                  {" · "}
                  <Link className="underline" href="/tasks">
                    My tasks
                  </Link>
                </p>
              </>
            );
          })()
        )}
      </div>
    </Shell>
  );
}
