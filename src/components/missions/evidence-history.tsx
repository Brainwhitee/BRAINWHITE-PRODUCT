import { parseCriterionResults, type EvidenceVersion } from "@/lib/domain/mission-evidence";

const outcomeText = (o: string) => (o === "ACCEPTED" ? "Accepted" : "Revision requested");

// Read-only list of evidence versions, newest first, with the mentor's decision on each.
export function EvidenceHistory({ history, criteria }: { history: EvidenceVersion[]; criteria: { id: string; text: string }[] }) {
  if (history.length === 0) return null;
  const textOf = new Map(criteria.map((c) => [c.id, c.text]));
  return (
    <ol className="space-y-4">
      {history.map((h) => (
        <li key={h.id} className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
          <p className="font-medium text-slate-950">
            Version {h.version} · submitted {h.submittedAt.toDateString()} ·{" "}
            <a href={h.prUrl} target="_blank" rel="noopener noreferrer" className="underline">pull request</a>
          </p>
          <p className="mt-2 whitespace-pre-wrap text-slate-700">{h.explanation}</p>
          {h.decision ? (
            <div className="mt-3 border-t border-slate-200 pt-3">
              <p className="font-medium text-slate-950">{outcomeText(h.decision.outcome)} on {h.decision.decidedAt.toDateString()}</p>
              {h.decision.reason && <p className="mt-1 whitespace-pre-wrap text-slate-700">{h.decision.reason}</p>}
              <ul className="mt-2 space-y-1 text-slate-700">
                {parseCriterionResults(h.decision.criteria).map((c) => (
                  <li key={c.criterionId}>
                    {c.met ? "Met" : "Not met"}: {textOf.get(c.criterionId) ?? "criterion"}{c.note ? `. ${c.note}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-3 text-slate-500">Waiting for review.</p>
          )}
        </li>
      ))}
    </ol>
  );
}
