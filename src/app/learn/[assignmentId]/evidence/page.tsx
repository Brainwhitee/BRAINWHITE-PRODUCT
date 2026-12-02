import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { learnerMissions } from "@/lib/domain/mission-evidence";
import { parseAcceptance } from "@/lib/domain/missions";
import { Shell } from "@/components/Shell";
import { EvidenceForm } from "@/components/missions/evidence-forms";
import { EvidenceHistory } from "@/components/missions/evidence-history";

export default async function EvidencePage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const me = await requireUser();
  const { assignmentId } = await params;
  const r = await learnerMissions(db, me, assignmentId);
  if (!r.ok) notFound();

  return (
    <Shell user={me}>
      <div className="mb-6">
        <Link href={`/learn/${assignmentId}`} className="text-sm text-slate-500 hover:text-slate-950">Back to the path</Link>
        <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-950">Mission evidence</h1>
        <p className="mt-0.5 text-sm text-slate-500">Link your pull request and explain your design and test decisions. Your mentor reviews it against the rubric.</p>
      </div>

      {r.value.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center">
          <h2 className="font-semibold text-slate-950">No mission yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">Your manager has not published a mission for this path.</p>
        </div>
      ) : (
        <div className="max-w-2xl space-y-10">
          {r.value.map(({ mission: m, history }) => {
            const last = history[0];
            const canSubmit = m.repo.source === "github" && (!last || last.decision?.outcome === "REVISION_REQUESTED");
            const acceptance = parseAcceptance(m.taskAcceptance);
            return (
              <section key={m.id} className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-950">{m.title}</h2>
                  <p className="text-sm text-slate-500">Version {m.version} · {m.repo.location}{m.sourceSha ? ` · source ${m.sourceSha.slice(0, 7)}` : ""}</p>
                </div>
                <div>
                  <h3 className="text-sm font-medium text-slate-950">{m.taskTitle}</h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{m.taskDescription}</p>
                  {acceptance.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul>}
                </div>
                <div>
                  <h3 className="text-sm font-medium text-slate-950">Rubric</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">{m.criteria.map((c) => <li key={c.id}>{c.text}{c.required ? "" : " (optional)"}</li>)}</ul>
                </div>
                {canSubmit && <EvidenceForm assignmentId={assignmentId} missionId={m.id} repo={m.repo.location} nextVersion={(last?.version ?? 0) + 1} />}
                {m.repo.source !== "github" && <p className="text-sm text-slate-500">This repository is not connected from GitHub, so a pull request cannot be linked yet. Ask your manager.</p>}
                <EvidenceHistory history={history} criteria={m.criteria} />
              </section>
            );
          })}
        </div>
      )}
    </Shell>
  );
}
