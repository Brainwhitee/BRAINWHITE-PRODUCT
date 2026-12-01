import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { ExperienceFooter } from "@/components/experience/footer";
import { PricingSection } from "@/components/pricing/pricing-section";
import { SonarGrid } from "@/components/ui/sonar-grid";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Pricing for BrainWhite is agreed with each design partner team.",
  openGraph: {
    title: "BrainWhite Pricing",
    description: "Pricing for BrainWhite is agreed with each design partner team.",
    url: "https://brainwhite.com/pricing",
    siteName: "BrainWhite",
    type: "website",
  },
};

const faqs = [
  {
    q: "How do I get started?",
    a: "Book a demo. We connect one repository through the GitHub App and onboard an engineer onto one service with you.",
  },
  {
    q: "Is my source code stored?",
    a: "Yes. The repository is downloaded to a temporary directory for analysis and that directory is deleted afterwards. The text of each indexed file (with detected secrets redacted) is stored in our database so the code viewer and assistant can use it. Excerpts are sent to AI model providers to write summaries and answers.",
  },
  {
    q: "Can I connect private repositories?",
    a: "Yes. Install the GitHub App on your organization, or supply a personal access token, which we store encrypted.",
  },
  {
    q: "What programming languages are supported?",
    a: "Symbol extraction and import resolution cover TypeScript, JavaScript, Python and Java. Files in other languages are indexed and can be read, but without symbol-level analysis.",
  },
];

export default function PricingPage() {
  return (
    <main className="min-h-screen bg-white text-neutral-900 selection:bg-neutral-900 selection:text-white">
      {/* Hero Section - Solid White with Strict Executive Minimalism & Sonar Grid */}
      <section className="relative pt-32 sm:pt-40 pb-20 px-6 sm:px-10 md:px-16 max-w-7xl mx-auto overflow-hidden">
        {/* Interactive Sonar Grid Canvas Background */}
        <SonarGrid className="absolute inset-0 z-0" />

        <div className="relative z-10 flex flex-col items-center text-center max-w-4xl mx-auto mb-16">
          {/* Heading - Pure Black & White, No Badges */}
          <h1 className="text-4xl sm:text-6xl md:text-7xl font-extrabold uppercase tracking-tight text-neutral-950 mb-6">
            Pricing
          </h1>

          {/* Subheading - Single Clean Line, No Subheading 2 */}
          <p className="text-base sm:text-lg md:text-xl text-neutral-600 font-sans max-w-2xl leading-relaxed">
            We are working with a small number of design partner teams. Book a demo to discuss your team.
          </p>
        </div>

        {/* Interactive Pricing Section */}
        <div className="relative z-10">
          <PricingSection />
        </div>

        {/* Enterprise Security Callout Banner */}
        <div className="relative z-10 mt-20 max-w-5xl mx-auto rounded-3xl border border-neutral-200 bg-neutral-50/70 p-8 sm:p-10 flex flex-col md:flex-row items-center justify-between gap-6 shadow-xs">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-white border border-neutral-200 flex items-center justify-center shrink-0 shadow-2xs">
              <ShieldCheck className="w-6 h-6 text-neutral-900" />
            </div>
            <div>
              <h4 className="text-base font-bold text-neutral-950 mb-1">Security</h4>
              <p className="text-xs text-neutral-600 font-sans max-w-xl">
                Access tokens are encrypted at rest and security-relevant actions are written to an audit log.
              </p>
            </div>
          </div>
          <Link
            href="/security"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-neutral-300 hover:border-neutral-900 bg-white text-xs font-semibold text-neutral-900 hover:bg-neutral-50 transition-colors shrink-0 shadow-2xs"
          >
            <span>Security details</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Frequently Asked Questions */}
        <div className="relative z-10 mt-24 max-w-4xl mx-auto">
          <h2 className="text-2xl sm:text-4xl font-bold uppercase tracking-tight text-neutral-950 text-center mb-12">
            Frequently Asked Questions
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {faqs.map((faq, i) => (
              <div key={i} className="p-6 rounded-2xl border border-neutral-200 bg-neutral-50/50 shadow-xs">
                <h3 className="text-sm font-bold text-neutral-950 mb-2">{faq.q}</h3>
                <p className="text-xs text-neutral-600 leading-relaxed font-sans">{faq.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <ExperienceFooter 
        preset="paper" 
        palette={{ background: "#ffffff", ink: "#0a0a0a", accent: "#0a0a0a" }} 
      />
    </main>
  );
}
