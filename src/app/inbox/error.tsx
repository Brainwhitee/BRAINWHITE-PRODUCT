"use client";

export default function InboxError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-950 dark:text-white">Inbox</h1>
      <p className="mt-2 text-sm text-slate-500">Your inbox could not be loaded. Try again in a moment.</p>
      <button
        type="button"
        onClick={reset}
        className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 dark:text-white dark:hover:bg-slate-900"
      >
        Try again
      </button>
    </div>
  );
}
