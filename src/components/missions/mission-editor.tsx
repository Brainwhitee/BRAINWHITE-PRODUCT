"use client";

import { useActionState, useState } from "react";
import { saveMission } from "@/app/missions/actions";
import { inputCls } from "@/components/ActionForm";

export type EditorMission = {
  id: string;
  title: string;
  repoId: string;
  pathId: string | null;
  mentorId: string;
  taskTitle: string;
  taskDescription: string;
  taskAcceptance: string[];
  criteria: { text: string; required: boolean }[];
};

type Option = { id: string; label: string };

const labelCls = "block text-sm font-medium text-slate-900 mb-1";
const hintCls = "text-xs text-slate-500 mt-1";

export function MissionEditor({ mission, repos, mentors, paths }: { mission?: EditorMission; repos: Option[]; mentors: Option[]; paths: Option[] }) {
  const [state, formAction, pending] = useActionState(saveMission, undefined);
  const [criteria, setCriteria] = useState(mission?.criteria.length ? mission.criteria : [{ text: "", required: true }]);

  return (
    <form action={formAction} className="space-y-6 max-w-2xl">
      {mission && <input type="hidden" name="id" value={mission.id} />}
      <input type="hidden" name="criteria" value={JSON.stringify(criteria.filter((c) => c.text.trim()))} />

      <div>
        <label htmlFor="title" className={labelCls}>Mission title</label>
        <input id="title" name="title" defaultValue={mission?.title} className={inputCls} required minLength={3} maxLength={120} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="repoId" className={labelCls}>Repository (service)</label>
          <select id="repoId" name="repoId" defaultValue={mission?.repoId ?? ""} className={inputCls} required>
            <option value="" disabled>Choose a repository</option>
            {repos.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="mentorId" className={labelCls}>Mentor</label>
          <select id="mentorId" name="mentorId" defaultValue={mission?.mentorId ?? ""} className={inputCls} required>
            <option value="" disabled>Choose a mentor</option>
            {mentors.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="pathId" className={labelCls}>Learning path (optional)</label>
        <select id="pathId" name="pathId" defaultValue={mission?.pathId ?? ""} className={inputCls}>
          <option value="">None</option>
          {paths.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <p className={hintCls}>The lessons the learner reads before starting the task.</p>
      </div>

      <fieldset className="space-y-4">
        <legend className="text-base font-semibold text-slate-950">Task</legend>
        <div>
          <label htmlFor="taskTitle" className={labelCls}>Issue title</label>
          <input id="taskTitle" name="taskTitle" defaultValue={mission?.taskTitle} className={inputCls} required minLength={3} maxLength={200} />
        </div>
        <div>
          <label htmlFor="taskDescription" className={labelCls}>Issue description</label>
          <textarea id="taskDescription" name="taskDescription" defaultValue={mission?.taskDescription} rows={5} maxLength={5000} className={inputCls} />
        </div>
        <div>
          <label htmlFor="taskAcceptance" className={labelCls}>Acceptance criteria</label>
          <textarea id="taskAcceptance" name="taskAcceptance" defaultValue={mission?.taskAcceptance.join("\n")} rows={4} className={inputCls} />
          <p className={hintCls}>One per line.</p>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-base font-semibold text-slate-950">Mentor rubric</legend>
        <p className="text-xs text-slate-500">The mentor accepts the contribution against these. Publishing needs at least one required criterion.</p>
        {criteria.map((c, i) => (
          <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              aria-label={`Criterion ${i + 1}`}
              value={c.text}
              maxLength={300}
              onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              className={inputCls}
              placeholder="For example: explains how a request reaches the handler"
            />
            <label className="flex items-center gap-2 text-sm text-slate-700 whitespace-nowrap">
              <input type="checkbox" checked={c.required} onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))} />
              Required
            </label>
            <button type="button" className="text-sm text-slate-500 hover:text-slate-950 text-left" onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        {criteria.length < 15 && (
          <button type="button" className="text-sm font-medium text-slate-950 underline" onClick={() => setCriteria([...criteria, { text: "", required: true }])}>
            Add criterion
          </button>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className="rounded-md bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50">
          {pending ? "Saving..." : mission ? "Save draft" : "Create draft"}
        </button>
        <p role="status" aria-live="polite" className={state?.error ? "text-sm text-red-700" : "text-sm text-slate-600"}>
          {state?.error ?? state?.message}
        </p>
      </div>
    </form>
  );
}
