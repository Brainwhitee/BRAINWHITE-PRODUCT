import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listNotifications, listOpenBlockers } from "@/lib/domain/inbox";
import { Shell } from "@/components/Shell";
import { InboxButton } from "./InboxButton";
import { markAllRead, markRead } from "./actions";
import { parsePage } from "./page-param";

const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function Inbox({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const me = await requirePermission("members:view");
  const page = parsePage((await searchParams).page);
  const [{ items, hasNext, unread }, blockers] = await Promise.all([listNotifications(me, page), listOpenBlockers(me)]);
  const manager = can(me.role, "paths:manage");

  return (
    <Shell user={me}>
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950 dark:text-white">Inbox</h1>
        <p className="mt-1 text-sm text-slate-500">
          {manager ? "Blocked learners in your organisation" : "Blocked learners you mentor"}, and notifications sent to you.
        </p>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-transparent">
          <h2 className="font-semibold text-slate-950 dark:text-white">Blocked</h2>
          {blockers.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No learner is blocked right now.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
              {blockers.map((b) => (
                <li key={b.taskAssignmentId} className="py-3 text-sm">
                  <p className="text-slate-950 dark:text-white">
                    <Link className="font-semibold underline" href={`/people/${b.assignmentId}`}>
                      {b.learnerName}
                    </Link>{" "}
                    is blocked on{" "}
                    <Link className="underline" href={`/tasks/${b.taskAssignmentId}`}>
                      {b.taskTitle}
                    </Link>
                  </p>
                  <p className="mt-0.5 text-slate-500">
                    {b.reason ?? "No reason given"}
                    {b.since ? ` · since ${when(b.since)}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-transparent">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-950 dark:text-white">
              Notifications{unread > 0 ? ` (${unread} unread)` : ""}
            </h2>
            {unread > 0 && <InboxButton action={markAllRead} label="Mark all as read" />}
          </div>
          {items.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              {page > 1 ? "No notifications on this page." : "No notifications yet. Help requests, completed paths and overdue tasks appear here."}
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((n) => (
                <li key={n.id} className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className={n.readAt ? "text-slate-500" : "font-semibold text-slate-950 dark:text-white"}>{n.title}</p>
                    <p className="mt-0.5 break-words text-slate-500">{n.body}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {when(n.createdAt)}
                      {n.readAt ? " · read" : ""}
                    </p>
                  </div>
                  {!n.readAt && <InboxButton action={markRead} id={n.id} label="Mark as read" />}
                </li>
              ))}
            </ul>
          )}
          {(page > 1 || hasNext) && (
            <nav className="mt-4 flex justify-between text-sm" aria-label="Notification pages">
              {page > 1 ? (
                <Link className="underline" href={`/inbox?page=${page - 1}`}>
                  Newer
                </Link>
              ) : (
                <span />
              )}
              {hasNext && (
                <Link className="underline" href={`/inbox?page=${page + 1}`}>
                  Older
                </Link>
              )}
            </nav>
          )}
        </section>
      </div>
    </Shell>
  );
}
