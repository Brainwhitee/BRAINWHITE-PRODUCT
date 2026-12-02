import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { reviewQueue } from "@/lib/domain/mission-evidence";
import { Shell } from "@/components/Shell";

export default async function Reviews() {
  const me = await requirePermission("missions:view");
  const rows = await reviewQueue(db, me);

  return (
    <Shell user={me}>
      <div className="mb-6">
        <Link href="/missions" className="text-sm text-slate-500 hover:text-slate-950">Missions</Link>
        <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-950">Evidence to review</h1>
        <p className="mt-0.5 text-sm text-slate-500">Oldest submissions first.</p>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center">
          <h2 className="font-semibold text-slate-950">Nothing to review</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">New mission evidence from your learners appears here.</p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/missions/reviews/${r.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-medium text-slate-950">{r.mission.title}</span>
                <span className="text-sm text-slate-500">{r.learnerName} · version {r.version} · {r.submittedAt.toDateString()}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
