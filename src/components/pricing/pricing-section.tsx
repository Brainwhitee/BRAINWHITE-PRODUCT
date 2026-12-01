import Link from "next/link";
import { Check, ArrowRight } from "lucide-react";

const included = [
  "Index a GitHub repository into a knowledge graph of files, symbols and imports",
  "Learning paths and tasks tied to your code",
  "An assistant grounded in the indexed repository",
  "Pull request tracking through the GitHub App",
  "Weekly and final onboarding reports",
];

export function PricingSection() {
  return (
    <div className="w-full max-w-2xl mx-auto rounded-3xl border border-neutral-200 bg-white p-8 sm:p-10 shadow-xs">
      <h2 className="text-xl font-bold tracking-tight text-neutral-950 mb-2">Design partner program</h2>
      <p className="text-sm leading-relaxed text-neutral-600 font-sans mb-6">
        We are onboarding a small number of engineering teams. Pricing is agreed with each team directly.
      </p>
      <div className="space-y-3 mb-8">
        {included.map((feat) => (
          <div key={feat} className="flex items-start gap-2.5 text-sm text-neutral-700">
            <Check className="w-4 h-4 shrink-0 mt-0.5 text-neutral-900" />
            <span className="leading-relaxed">{feat}</span>
          </div>
        ))}
      </div>
      <Link
        href="/book-demo"
        className="w-full py-3.5 px-4 rounded-2xl text-xs font-bold uppercase tracking-wider bg-neutral-950 text-white hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2"
      >
        <span>Book a demo</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </Link>
    </div>
  );
}
