"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";
import { btnCls } from "./form-styles";

// `submit` renders the default submit button. Omit it when the children provide their own submit
// buttons (for example two buttons with different `name`/`value` pairs).
export function ActionForm({
  action,
  children,
  submit,
  className = "space-y-3",
}: {
  action: (s: FormState, fd: FormData) => Promise<FormState>;
  children: React.ReactNode;
  submit?: string;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className} aria-busy={pending}>
      {children}
      {state?.error && (
        <p role="alert" className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-lg">
          {state.error}
        </p>
      )}
      {state?.message && (
        <p role="status" className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg">
          {state.message}
        </p>
      )}
      {submit && <button className={btnCls} disabled={pending}>
        {pending ? "Working…" : submit}
      </button>}
    </form>
  );
}
