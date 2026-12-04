import Link from "next/link";
import { Check } from "lucide-react";
import type { FirstRunStep } from "@/lib/domain/first-run";

export function FirstRunChecklist({ steps }: { steps: FirstRunStep[] }) {
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <section className="mb-8 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs" aria-labelledby="first-run-title">
      <h2 id="first-run-title" className="text-base font-semibold text-slate-950">
        Set up your workspace
      </h2>
      <p className="mt-0.5 text-sm text-slate-500">
        {done} of {steps.length} steps done. This list disappears when every step is complete.
      </p>
      <ol className="mt-4 divide-y divide-slate-100">
        {steps.map((s, i) => (
          <li key={s.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                  s.done ? "border-slate-950 bg-slate-950 text-white" : "border-slate-300 text-slate-500"
                }`}
                aria-hidden="true"
              >
                {s.done ? <Check className="size-3" /> : i + 1}
              </span>
              <div className="min-w-0">
                <p className={`text-sm ${s.done ? "text-slate-500 line-through" : "font-semibold text-slate-950"}`}>
                  {s.label}
                  <span className="sr-only">{s.done ? " (done)" : " (not done)"}</span>
                </p>
                {!s.done && <p className="text-sm text-slate-500">{s.hint}</p>}
              </div>
            </div>
            {!s.done && (
              <Link
                href={s.href}
                className={`self-start rounded-lg px-3 py-1.5 text-xs font-semibold sm:self-auto ${
                  s === next ? "bg-black text-white hover:bg-slate-800" : "border border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                {s === next ? "Start" : "Open"}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
