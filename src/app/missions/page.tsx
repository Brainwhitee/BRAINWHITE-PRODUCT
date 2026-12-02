import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/rbac";
import { listMissions } from "@/lib/domain/missions";
import { Shell } from "@/components/Shell";

export default async function Missions({ searchParams }: { searchParams: Promise<{ after?: string }> }) {
  const me = await requirePermission("missions:view");
  const { after } = await searchParams;
  const r = await listMissions(db, me, { cursor: after });
  const { items, nextCursor } = r.ok ? r.value : { items: [], nextCursor: null };
  const [repos, users] = await Promise.all([
    db.repository.findMany({ where: { orgId: me.orgId, id: { in: items.map((m) => m.repoId) } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { orgId: me.orgId, id: { in: items.map((m) => m.mentorId) } }, select: { id: true, name: true } }),
  ]);
  const repoName = new Map(repos.map((x) => [x.id, x.name]));
  const userName = new Map(users.map((x) => [x.id, x.name]));
  const canManage = can(me.role, "missions:manage");

  return (
    <Shell user={me}>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-950">Missions</h1>
          <p className="mt-0.5 text-sm text-slate-500">One service, one real task and a rubric your mentor accepts against.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/missions/reviews" className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-slate-50">
            Evidence to review
          </Link>
          {canManage && (
            <Link href="/missions/new" className="rounded-md bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
              New mission
            </Link>
          )}
        </div>
      </div>

      {!r.ok ? (
        <p className="text-sm text-slate-600">{r.message}</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center">
          <h2 className="font-semibold text-slate-950">No missions yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            {canManage ? "Create a draft for one service: pick the repository and mentor, write the task and the rubric." : "A manager has not created a mission yet."}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {items.map((m) => (
            <li key={m.id}>
              <Link href={`/missions/${m.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-medium text-slate-950">{m.title}</span>
                <span className="text-sm text-slate-500">
                  {repoName.get(m.repoId) ?? "Unknown repository"} · mentor {userName.get(m.mentorId) ?? "unknown"} · version {m.version} · {m.status.toLowerCase()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <div className="mt-4">
          <Link href={`/missions?after=${encodeURIComponent(nextCursor)}`} className="text-sm font-medium text-slate-950 underline">
            Older missions
          </Link>
        </div>
      )}
    </Shell>
  );
}
