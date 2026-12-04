"use client";

import { useState, useTransition } from "react";
import { Copy, Check } from "lucide-react";
import { regenerateInviteLink } from "@/app/actions";

// Raw invite tokens are not stored, so copying issues a fresh link (the previous link stops working).
export function CopyInviteButton({ invitationId }: { invitationId: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualLink, setManualLink] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const handleCopy = () => {
    setError(null);
    setManualLink(null);
    startTransition(async () => {
      const res = await regenerateInviteLink(invitationId);
      if (!res.link) {
        setError(res.error ?? "Could not create a link.");
        return;
      }
      try {
        await navigator.clipboard.writeText(res.link);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } catch {
        // Clipboard blocked by the browser: show the link so it can be copied by hand.
        setManualLink(res.link);
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleCopy}
        disabled={pending}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200/80 disabled:opacity-60"
        title="Create a new invitation link and copy it. The previous link stops working."
      >
        {copied ? <Check className="size-3 text-slate-600" /> : <Copy className="size-3 text-slate-600" />}
        <span>{copied ? "Link copied" : "Copy link"}</span>
      </button>
      {error && <span role="alert" className="text-xs text-slate-500">{error}</span>}
      {manualLink && (
        <input
          readOnly
          value={manualLink}
          aria-label="Invitation link"
          onFocus={(e) => e.currentTarget.select()}
          className="w-64 rounded border border-slate-200 px-2 py-1 font-mono text-xs text-slate-800"
        />
      )}
    </div>
  );
}
