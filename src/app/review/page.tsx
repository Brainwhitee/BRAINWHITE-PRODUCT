import Link from "next/link";
import { Shell } from "@/components/Shell";
import { REVIEW_QUEUE_LIMIT } from "@/lib/domain/review-queue";
import { loadReviewQueue } from "./load";

const card = "rounded-2xl border border-slate-200 bg-white shadow-xs";
const empty = "rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500";
const more = "mt-2 text-xs text-slate-500";

export default async function ReviewQueue() {
  const { me, learners, reviews } = await loadReviewQueue();

  return (
    <Shell user={me}>
      <div className="mb-6">
        <h1 className="text-xl font-bold tracking-tight text-slate-950">My review queue</h1>
        <p className="mt-0.5 text-sm text-slate-500">The people you mentor and the work waiting on your review.</p>
      </div>

      <section className="mb-8">
        <h2 className="mb-2 text-sm font-semibold text-slate-950">Waiting for review</h2>
        {reviews.rows.length === 0 ? (
          <p className={empty}>
            Nothing is waiting for you. Tasks appear here when a learner you mentor, or a task you review, has a pull request in review.
            See every task on the <Link className="underline" href="/tasks">Tasks board</Link>.
          </p>
        ) : (
          <ul className={`${card} divide-y divide-slate-100`}>
            {reviews.rows.map((r) => (
              <li key={r.taskAssignmentId} className="flex flex-col gap-1 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-950">{r.taskTitle}</div>
                  <div className="text-xs text-slate-500">
                    {r.learnerName} · due {r.dueAt.toDateString()}
                    {r.pr ? <> · <a className="underline" href={r.pr.url} target="_blank" rel="noopener noreferrer">PR #{r.pr.number}</a></> : " · no open PR linked"}
                  </div>
                </div>
                <Link className="shrink-0 text-sm font-semibold text-slate-950 underline" href={`/tasks/${r.taskAssignmentId}`}>Review task</Link>
              </li>
            ))}
          </ul>
        )}
        {reviews.hasMore && <p className={more}>Showing the first {REVIEW_QUEUE_LIMIT}. Clear some reviews to see the rest.</p>}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-950">My learners</h2>
        {learners.rows.length === 0 ? (
          <p className={empty}>
            You are not mentoring anyone yet. A manager sets the mentor when assigning a learning path
            {me.role === "MENTOR" ? "." : <> from its page under <Link className="underline" href="/paths">Learning Paths</Link>.</>}
          </p>
        ) : (
          <ul className={`${card} divide-y divide-slate-100`}>
            {learners.rows.map((l) => (
              <li key={l.assignmentId} className="flex flex-col gap-1 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-950">{l.name}</div>
                  <div className="text-xs text-slate-500">
                    {l.pathTitle} · started {l.startDate.toDateString()} ·{" "}
                    {l.progressPct === null ? "no required items" : `${l.completedItems}/${l.totalItems} required items (${l.progressPct}%)`}
                  </div>
                </div>
                <Link className="shrink-0 text-sm font-semibold text-slate-950 underline" href={`/people/${l.assignmentId}`}>View progress</Link>
              </li>
            ))}
          </ul>
        )}
        {learners.hasMore && <p className={more}>Showing the {REVIEW_QUEUE_LIMIT} most recent learners.</p>}
      </section>
    </Shell>
  );
}
