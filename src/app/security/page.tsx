import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ExperienceFooter } from "@/components/experience/footer";
import { SonarGrid } from "@/components/ui/sonar-grid";
import { GradientCard } from "@/components/ui/gradient-card";

export const metadata: Metadata = {
  title: "Security",
  description: "How BrainWhite handles your code and credentials: encrypted tokens, secret redaction, role-based access and org-scoped data.",
  openGraph: {
    title: "BrainWhite Security",
    description: "How BrainWhite handles your repository, tokens and access.",
    url: "https://brainwhite.com/security",
    siteName: "BrainWhite",
    type: "website",
  },
};

const securityPillars = [
  {
    iconName: "eye",
    title: "Temporary Checkout",
    desc: "The repository is downloaded to a temporary directory for analysis and that directory is deleted when the run ends. The text of indexed files is kept in the database so the code viewer and assistant can use it.",
  },
  {
    iconName: "shield",
    title: "Secret Redaction",
    desc: "Private keys, cloud and GitHub tokens, API keys and password assignments found in source files are replaced with a placeholder before the text is stored or sent to an AI model provider.",
  },
  {
    iconName: "lock",
    title: "AES-256-GCM Authenticated Encryption",
    desc: "GitHub access tokens are encrypted at rest using AES-256-GCM with a unique random nonce per value.",
  },
  {
    iconName: "key",
    title: "Strict Role-Based Access Control",
    desc: "Owner, Manager, Mentor and Candidate roles are checked on the server, and data access is scoped to your organization.",
  },
  {
    iconName: "server",
    title: "Organization Scoping",
    desc: "Every record belongs to an organization and data access is scoped to your organization, so one organization cannot read another's data.",
  },
  {
    iconName: "filecheck",
    title: "Rate Limiting & Brute-Force Lockout",
    desc: "Database-backed rate limiting protects authentication endpoints against credential stuffing and brute-force attacks (5 failed attempts trigger a 15-minute lockout).",
  },
];

const faqs = [
  {
    q: "Does BrainWhite store our proprietary source code?",
    a: "Yes. Besides symbols, dependency edges and file paths, we store the text of each indexed file with detected secrets redacted. Only the temporary checkout used during analysis is deleted.",
  },
  {
    q: "Is my code sent to AI providers?",
    a: "Yes. Excerpts of indexed code, after secret redaction, are sent to third-party AI model providers to write summaries and answer questions. We do not use your code to train models ourselves. Each provider's own data terms apply.",
  },
  {
    q: "What permissions does the GitHub integration require?",
    a: "The GitHub App is used to read repository contents and metadata.",
  },
  {
    q: "Do you hold a SOC 2 report or other certification?",
    a: "No. BrainWhite has no compliance certification yet. Traffic uses HTTPS, passwords are hashed, GitHub tokens are encrypted at rest, and sign-in and account actions are written to an audit log.",
  },
];

export default function SecurityPage() {
  return (
    <main className="min-h-screen bg-white text-neutral-900 selection:bg-neutral-900 selection:text-white">
      {/* Hero Section - Solid White with Strict Executive Minimalism & Sonar Grid */}
      <section className="relative pt-32 sm:pt-40 pb-20 px-6 sm:px-10 md:px-16 max-w-7xl mx-auto overflow-hidden">
        {/* Interactive Sonar Grid Canvas Background */}
        <SonarGrid className="absolute inset-0 z-0" />

        <div className="relative z-10 flex flex-col items-center text-center max-w-4xl mx-auto">
          {/* Heading - Pure Black & White, No Badges */}
          <h1 className="text-4xl sm:text-6xl md:text-7xl font-extrabold uppercase tracking-tight text-neutral-950 mb-6">
            How BrainWhite Handles Your Code
          </h1>

          {/* Subheading - Single Clean Line, No Subheading 2 */}
          <p className="text-base sm:text-lg md:text-xl text-neutral-600 font-sans max-w-2xl leading-relaxed mb-10">
            What we store, what we send to AI providers, and how access is controlled.
          </p>

          <div className="flex flex-col sm:flex-row items-center gap-4 w-full sm:w-auto">
            <Link
              href="/signup"
              className="inline-flex items-center justify-center gap-3 w-full sm:w-auto bg-neutral-950 hover:bg-neutral-800 text-white font-bold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-all shadow-sm"
            >
              <span>Get started</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/book-demo"
              className="inline-flex items-center justify-center gap-2 w-full sm:w-auto border border-neutral-300 hover:border-neutral-900 bg-white text-neutral-900 font-semibold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-colors"
            >
              <span>Talk to us</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 6 Security Pillars Grid - Replaced with GradientCards without micro badges */}
      <section className="py-24 sm:py-32 px-6 sm:px-10 md:px-16 max-w-7xl mx-auto border-t border-neutral-200">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="text-xs font-mono uppercase tracking-widest text-neutral-500 block mb-2 font-medium">
            Security
          </span>
          <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-tight text-neutral-950 mb-4">
            How We Protect Your Code
          </h2>
          <p className="text-sm sm:text-base text-neutral-600 font-sans">
            What the product does today.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {securityPillars.map((p, idx) => (
            <GradientCard
              key={p.title}
              iconName={p.iconName}
              title={p.title}
              description={p.desc}
              gradient={idx % 2 === 0 ? "mesh" : "subtle-slate"}
            />
          ))}
        </div>
      </section>

      {/* Security FAQs */}
      <section className="py-24 sm:py-32 px-6 sm:px-10 md:px-16 max-w-5xl mx-auto border-t border-neutral-200">
        <div className="text-center mb-16">
          <span className="text-xs font-mono uppercase tracking-widest text-neutral-500 block mb-2 font-medium">
            FAQ
          </span>
          <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-tight text-neutral-950 mb-4">
            Security Questions Answered
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {faqs.map((faq, i) => (
            <div key={i} className="p-8 rounded-3xl border border-neutral-200 bg-neutral-50/60 shadow-xs hover:border-neutral-900 transition-colors">
              <h3 className="text-base font-bold text-neutral-950 mb-3">{faq.q}</h3>
              <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed font-sans font-light">{faq.a}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="py-20 px-6 sm:px-10 md:px-16 max-w-5xl mx-auto text-center border-t border-neutral-200">
        <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-tight text-neutral-950 mb-6">
          Questions about security?
        </h2>
        <p className="text-sm sm:text-base text-neutral-600 max-w-xl mx-auto mb-8 font-sans font-light">
          Book a call with our engineering team to go through your security questions.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
          <Link
            href="/book-demo"
            className="inline-flex items-center justify-center gap-3 w-full sm:w-auto bg-neutral-950 hover:bg-neutral-800 text-white font-bold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-transform shadow-sm"
          >
            <span>Book a call</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>

      <ExperienceFooter 
        preset="paper" 
        palette={{ background: "#ffffff", ink: "#0a0a0a", accent: "#0a0a0a" }} 
      />
    </main>
  );
}
