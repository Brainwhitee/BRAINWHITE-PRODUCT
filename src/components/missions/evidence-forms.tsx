"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { decideEvidenceAction, submitEvidenceAction } from "@/app/missions/evidence-actions";
import { inputCls } from "@/components/ActionForm";

const primary = "rounded-md bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50";
const secondary = "rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-slate-50 disabled:opacity-50";

// Submit through the action without React's automatic form reset, so a rejected submission keeps what was typed.
const keepValues = (action: (fd: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
  startTransition(() => action(data));
};

function Status({ state }: { state: { error?: string; message?: string } | undefined }) {
  return (
    <p role="status" aria-live="polite" className={state?.error ? "text-sm text-red-700" : "text-sm text-slate-600"}>
      {state?.error ?? state?.message}
    </p>
  );
}

export function EvidenceForm({ assignmentId, missionId, repo, nextVersion }: { assignmentId: string; missionId: string; repo: string; nextVersion: number }) {
  const [state, formAction, pending] = useActionState(submitEvidenceAction, undefined);
  if (state?.success) return <Status state={state} />;
  return (
    <form onSubmit={keepValues(formAction)} className="space-y-3">
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <input type="hidden" name="missionId" value={missionId} />
      <label className="block text-sm font-medium text-slate-950">
        Pull request link
        <input name="prUrl" type="url" required maxLength={300} placeholder={`https://github.com/${repo}/pull/123`} className={`mt-1 ${inputCls}`} />
      </label>
      <label className="block text-sm font-medium text-slate-950">
        Design and test decisions
        <textarea name="explanation" required minLength={50} maxLength={4000} rows={7} className={`mt-1 ${inputCls}`}
          placeholder="Which code path you changed and why, what you tested and how, what you are unsure about." />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className={primary}>{pending ? "Submitting..." : nextVersion > 1 ? `Submit version ${nextVersion}` : "Submit for review"}</button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function DecisionForm({ evidenceId, criteria }: { evidenceId: string; criteria: { id: string; text: string; required: boolean }[] }) {
  const [state, formAction, pending] = useActionState(decideEvidenceAction, undefined);
  if (state?.success) return <Status state={state} />;
  return (
    <form onSubmit={keepValues(formAction)} className="space-y-4">
      <input type="hidden" name="evidenceId" value={evidenceId} />
      <fieldset className="space-y-3">
        <legend className="text-base font-semibold text-slate-950">Rubric</legend>
        {criteria.map((c) => (
          <div key={c.id} className="space-y-1">
            <input type="hidden" name="criterionId" value={c.id} />
            <label className="flex items-start gap-2 text-sm text-slate-950">
              <input type="checkbox" name={`met:${c.id}`} className="mt-1" />
              <span>{c.text}{c.required ? "" : " (optional)"}</span>
            </label>
            <input name={`note:${c.id}`} maxLength={500} placeholder="Note (optional)" aria-label={`Note for ${c.text}`} className={inputCls} />
          </div>
        ))}
      </fieldset>
      <label className="block text-sm font-medium text-slate-950">
        Reason
        <textarea name="reason" maxLength={2000} rows={4} className={`mt-1 ${inputCls}`} placeholder="Required when you request a revision: say what needs to change." />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button name="outcome" value="ACCEPTED" disabled={pending} className={primary}>{pending ? "Saving..." : "Accept"}</button>
        <button name="outcome" value="REVISION_REQUESTED" disabled={pending} className={secondary}>Request revision</button>
        <Status state={state} />
      </div>
    </form>
  );
}
