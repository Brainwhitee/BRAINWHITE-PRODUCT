import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { getEvidenceForReview } from "@/lib/domain/mission-evidence";
import { parseAcceptance } from "@/lib/domain/missions";
import { Shell } from "@/components/Shell";
import { DecisionForm } from "@/components/missions/evidence-forms";
import { EvidenceHistory } from "@/components/missions/evidence-history";

export default async function ReviewPage({ params }: { params: Promise<{ evidenceId: string }> }) {
  const me = await requirePermission("missions:view");
  const { evidenceId } = await params;
  const r = await getEvidenceForReview(db, me, evidenceId);
  if (!r.ok) notFound();
  const { evidence: ev, history, learnerName, latest } = r.value;
  const m = ev.mission;
  const acceptance = parseAcceptance(m.taskAcceptance);

  return (
    <Shell user={me}>
      <div className="mb-6">
        <Link href="/missions/reviews" className="text-sm text-slate-500 hover:text-slate-950">Evidence to review</Link>
        <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-950">{m.title}</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {learnerName} · evidence version {ev.version} · mission version {m.version}{m.sourceSha ? ` · source ${m.sourceSha.slice(0, 7)}` : ""}
        </p>
      </div>

      <div className="grid max-w-5xl gap-8 lg:grid-cols-2">
        <div className="space-y-6">
          <section>
            <h2 className="text-base font-semibold text-slate-950">Pull request</h2>
            <a href={ev.prUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all text-sm text-slate-950 underline">{ev.prUrl}</a>
          </section>
          <section>
            <h2 className="text-base font-semibold text-slate-950">Design and test decisions</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{ev.explanation}</p>
          </section>
          <section>
            <h2 className="text-base font-semibold text-slate-950">{m.taskTitle}</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{m.taskDescription}</p>
            {acceptance.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul>}
          </section>
        </div>
        <div>
          {ev.decision ? (
            <p className="text-sm text-slate-600">This version has been reviewed. The decision is shown in the history below.</p>
          ) : !latest ? (
            <p className="text-sm text-slate-600">A newer version of this evidence exists. Review that one instead.</p>
          ) : (
            <DecisionForm evidenceId={ev.id} criteria={m.criteria.map((c) => ({ id: c.id, text: c.text, required: c.required }))} />
          )}
        </div>
      </div>

      <section className="mt-10 max-w-2xl">
        <h2 className="mb-3 text-base font-semibold text-slate-950">History</h2>
        <EvidenceHistory history={history} criteria={m.criteria} />
      </section>
    </Shell>
  );
}
