"use client";

import { useActionState } from "react";
import { missionLifecycle } from "@/app/missions/actions";

const primary = "rounded-md bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50";
const secondary = "rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-slate-50 disabled:opacity-50";

export function MissionLifecycle({ id, status }: { id: string; status: string }) {
  const [state, formAction, pending] = useActionState(missionLifecycle, undefined);
  if (status === "ARCHIVED") return null;

  return (
    <form action={formAction} className="mt-8 max-w-2xl border-t border-slate-200 pt-6">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap items-center gap-3">
        {status === "DRAFT" && (
          <button name="intent" value="publish" disabled={pending} className={primary}>
            {pending ? "Working..." : "Publish"}
          </button>
        )}
        {status === "PUBLISHED" && (
          <button name="intent" value="revise" disabled={pending} className={primary}>
            {pending ? "Working..." : "Create new version"}
          </button>
        )}
        <button
          name="intent"
          value="archive"
          disabled={pending}
          className={secondary}
          onClick={(e) => {
            if (!window.confirm(status === "DRAFT" ? "Discard this draft? It cannot be reopened." : "Archive this version? Learners can no longer start it.")) e.preventDefault();
          }}
        >
          {status === "DRAFT" ? "Discard draft" : "Archive"}
        </button>
      </div>
      <p role="status" aria-live="polite" className={state?.error ? "mt-3 text-sm text-red-700" : "mt-3 text-sm text-slate-600"}>
        {state?.error ?? state?.message}
      </p>
      {status === "DRAFT" && <p className="mt-1 text-xs text-slate-500">Publishing pins the repository&apos;s latest analysed commit and locks this version.</p>}
      {status === "PUBLISHED" && <p className="mt-1 text-xs text-slate-500">A new version starts as a draft. This published version stays unchanged.</p>}
    </form>
  );
}
