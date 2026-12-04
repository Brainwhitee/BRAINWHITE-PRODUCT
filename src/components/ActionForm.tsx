"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/app/actions";
import { btnCls, inputCls } from "./form-styles";

// Read-only link with a copy button. Falls back to selecting the text when the clipboard API is unavailable.
function CopyLink({ link }: { link: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setStatus("copied");
    } catch {
      ref.current?.select();
      setStatus("manual");
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <input
          ref={ref}
          readOnly
          value={link}
          aria-label="Invitation link"
          onFocus={(e) => e.currentTarget.select()}
          className={`${inputCls} font-mono text-xs`}
        />
        <button type="button" onClick={copy} className="shrink-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 hover:bg-slate-50 cursor-pointer">
          {status === "copied" ? "Copied" : "Copy"}
        </button>
      </div>
      {status === "manual" && <p className="text-xs text-slate-500">Copying is blocked in this browser. The link is selected: press Ctrl+C or Cmd+C.</p>}
    </div>
  );
}

// `submit` renders the default submit button. Omit it when the children provide their own submit
// buttons (for example two buttons with different `name`/`value` pairs).
export function ActionForm({
  action,
  children,
  submit,
  className = "space-y-3",
  keepValuesOnError = false,
}: {
  action: (s: FormState, fd: FormData) => Promise<FormState>;
  children: React.ReactNode;
  submit?: string;
  className?: string;
  // React 19 clears the form after an action. Set this to put the typed values back when the action returns an error, so the user can retry.
  keepValuesOnError?: boolean;
}) {
  const submitted = useRef<FormData | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(async (s: FormState, fd: FormData) => {
    submitted.current = fd;
    return action(s, fd);
  }, undefined);
  useEffect(() => {
    const values = submitted.current;
    const form = formRef.current;
    if (!keepValuesOnError || !state?.error || !values || !form) return;
    for (const el of Array.from(form.elements)) {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || !el.name) continue;
      if (el instanceof HTMLInputElement && (el.type === "password" || el.type === "file")) continue;
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.checked = values.getAll(el.name).includes(el.value);
      else if (values.has(el.name)) el.value = String(values.get(el.name));
    }
  }, [state, keepValuesOnError]);
  return (
    <form ref={formRef} action={formAction} className={className} aria-busy={pending}>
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
      {state?.inviteLink && <CopyLink key={state.inviteLink} link={state.inviteLink} />}
      {submit && <button className={btnCls} disabled={pending}>
        {pending ? "Working…" : submit}
      </button>}
    </form>
  );
}
