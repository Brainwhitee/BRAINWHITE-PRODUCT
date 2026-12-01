"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";

// Small form button for inbox actions: shows pending, then the action's result in muted text.
export function InboxButton({
  action,
  id,
  label,
}: {
  action: (s: FormState, fd: FormData) => Promise<FormState>;
  id?: string;
  label: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      {id && <input type="hidden" name="id" value={id} />}
      <button
        disabled={pending}
        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 dark:text-white dark:hover:bg-slate-900"
      >
        {pending ? "Saving..." : label}
      </button>
      {(state?.error || state?.message) && (
        <span role="status" className="text-xs text-slate-500">
          {state.error ?? state.message}
        </span>
      )}
    </form>
  );
}
