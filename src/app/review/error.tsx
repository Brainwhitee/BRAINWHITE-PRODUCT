"use client";

export default function ReviewError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="p-8 text-sm text-slate-500">
      <p className="mb-2 font-medium text-slate-950">The review queue could not be loaded.</p>
      <button className="underline" onClick={reset}>Try again</button>
    </div>
  );
}
