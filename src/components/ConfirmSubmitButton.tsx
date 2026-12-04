"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

// Two-step submit for destructive actions inside a server-action <form>. The first click only reveals
// the confirmation; the form submits only from the "Confirm" button. Escape or Cancel goes back.
export function ConfirmSubmitButton({
  children,
  prompt,
  confirmLabel = "Confirm",
  className,
}: {
  children: React.ReactNode;
  prompt: string;
  confirmLabel?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { pending } = useFormStatus();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Close again once the submission finishes so the row shows its new state.
  const [prevPending, setPrevPending] = useState(pending);
  if (prevPending !== pending) {
    setPrevPending(pending);
    if (!pending) setOpen(false);
  }
  useEffect(() => {
    if (open) confirmRef.current?.focus();
    else if (wasOpen.current) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <button ref={triggerRef} type="button" className={className} onClick={() => setOpen(true)}>
        {children}
      </button>
    );
  }

  return (
    <span
      role="group"
      aria-label={prompt}
      className="inline-flex flex-wrap items-center gap-2 text-xs"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <span className="text-slate-700">{prompt}</span>
      <button
        ref={confirmRef}
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-950 px-3 py-1.5 font-semibold text-white hover:bg-black disabled:opacity-50 cursor-pointer"
      >
        {pending ? "Working..." : confirmLabel}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => setOpen(false)}
        className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
      >
        Cancel
      </button>
    </span>
  );
}
