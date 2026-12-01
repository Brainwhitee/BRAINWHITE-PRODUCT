import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CheckCircle } from "lucide-react";
import { ExperienceFooter } from "@/components/experience/footer";
import { SonarGrid } from "@/components/ui/sonar-grid";
import { GradientCard } from "@/components/ui/gradient-card";

export const metadata: Metadata = {
  title: "How It Works — The 5-Step Developer Onboarding Engine",
  description: "Learn how BrainWhite indexes your repositories, generates personalized learning paths, and measures candidate readiness with real GitHub PRs.",
  openGraph: {
    title: "How BrainWhite Works — Zero to Production Engineer",
    description: "The 5-step automated workflow turning company repositories into interactive curricula.",
    url: "https://brainwhite.com/how-it-works",
    siteName: "BrainWhite",
    type: "website",
  },
};

const steps = [
  {
    num: "01",
    title: "Connect Your Organization & Repositories",
    desc: "Connect your GitHub organization; BrainWhite reads repository contents. Choose repositories to index, set your team's working days, and configure custom branch triggers.",
    bullets: [
      "OAuth 2.0 or GitHub App connection",
      "Per-repository branch tracking (main, master, staging)",
      "Instant organization workspace provisioning",
    ],
  },
  {
    num: "02",
    title: "Neural Codebase Ingestion & Graphing",
    desc: "BrainWhite parses AST symbols across all modules, files, and functions. It builds a bi-directional dependency graph capturing how services communicate.",
    bullets: [
      "Under 60-second full AST parsing",
      "Automatic detection of entry points, services, and routes",
      "Interactive graph visualization of system architecture",
    ],
  },
  {
    num: "03",
    title: "Adaptive Learning Path Synthesis",
    desc: "The engine synthesizes a personalized onboarding roadmap based on the candidate's target role (Frontend, Backend, Fullstack, AI) and seniority tier.",
    bullets: [
      "Interactive architectural handouts & symbol deep-dives",
      "Step-by-step reading modules grounded in real code",
      "AI chat tutor to answer codebase questions 24/7",
    ],
  },
  {
    num: "04",
    title: "Real Milestone Tasks & Pull Requests",
    desc: "Candidates write real code on feature branches. They build features, fix seeded bugs, and submit pull requests directly to GitHub.",
    bullets: [
      "Real GitHub webhook PR event tracking",
      "Pull request status and review tracked from GitHub",
      "AI feedback on architectural adherence before human review",
    ],
  },
  {
    num: "05",
    title: "7-Pillar Telemetry & Executive Reports",
    desc: "Engineering managers receive real-time telemetry on candidate progress, code hygiene, and readiness scores, complete with automated weekly digests and slide decks.",
    bullets: [
      "Quantitative 7-pillar developer evaluation",
      "AI-generated weekly executive report summaries",
      "Objective signal for hiring decisions and ramp-up tracking",
    ],
  },
];

const personas = [
  {
    iconName: "briefcase",
    role: "Engineering Leaders (CTO / VP Eng)",
    benefit: "Shorten engineering ramp time from 6 months to 2 weeks. Cut onboarding budget and accelerate time-to-first-production PR across new hires.",
  },
  {
    iconName: "users",
    role: "Engineering Managers & Leads",
    benefit: "Eliminate 20+ hours of repetitive weekly 1-on-1 walkthroughs. Get objective telemetry and weekly reports on how candidates grasp the codebase.",
  },
  {
    iconName: "code",
    role: "Software Engineers & Candidates",
    benefit: "No more stale wikis or guessing which file does what. Learn the codebase with an interactive graph and an AI mentor grounded in company code.",
  },
];

export default function HowItWorksPage() {
  return (
    <main className="min-h-screen bg-white text-neutral-900 selection:bg-neutral-900 selection:text-white">
      {/* Hero Section - Solid White with Strict Executive Minimalism & Sonar Grid */}
      <section className="relative pt-32 sm:pt-40 pb-20 px-6 sm:px-10 md:px-16 max-w-7xl mx-auto overflow-hidden">
        {/* Interactive Sonar Grid Canvas Background */}
        <SonarGrid className="absolute inset-0 z-0" />

        <div className="relative z-10 flex flex-col items-center text-center max-w-4xl mx-auto">
          {/* Heading - Pure Black & White, No Badges */}
          <h1 className="text-4xl sm:text-6xl md:text-7xl font-extrabold uppercase tracking-tight text-neutral-950 mb-6">
            How BrainWhite Takes Devs From Day One to Production
          </h1>

          {/* Subheading - Single Muted Line, No Subheading 2 */}
          <p className="text-base sm:text-lg md:text-xl text-neutral-600 font-sans max-w-2xl leading-relaxed mb-10">
            A structured, automated framework that transforms complex proprietary codebases into guided onboarding journeys without draining senior engineering resources.
          </p>

          <div className="flex flex-col sm:flex-row items-center gap-4 w-full sm:w-auto">
            <Link
              href="/signup"
              className="inline-flex items-center justify-center gap-3 w-full sm:w-auto bg-neutral-950 hover:bg-neutral-800 text-white font-bold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-all shadow-sm"
            >
              <span>Get Started in 60s</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/book-demo"
              className="inline-flex items-center justify-center gap-2 w-full sm:w-auto border border-neutral-300 hover:border-neutral-900 bg-white text-neutral-900 font-semibold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-colors"
            >
              <span>Book Interactive Demo</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 5-Step Process */}
      <section className="py-24 sm:py-32 px-6 sm:px-10 md:px-16 max-w-7xl mx-auto border-t border-neutral-200">
        <div className="space-y-8">
          {steps.map((step) => (
            <div
              key={step.num}
              className="rounded-3xl border border-neutral-200 bg-neutral-50/50 p-8 sm:p-12 hover:border-neutral-900 hover:bg-white transition-all duration-300 shadow-xs grid grid-cols-1 lg:grid-cols-12 gap-8 items-start group"
            >
              <div className="lg:col-span-3">
                <span className="text-5xl sm:text-7xl font-mono font-black text-neutral-300 group-hover:text-neutral-950 transition-colors">
                  {step.num}
                </span>
              </div>

              <div className="lg:col-span-9">
                <h3 className="text-2xl sm:text-3xl font-bold mb-3 tracking-tight text-neutral-950">
                  {step.title}
                </h3>
                <p className="text-sm sm:text-base text-neutral-600 leading-relaxed font-sans mb-6 max-w-3xl">
                  {step.desc}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-neutral-200">
                  {step.bullets.map((b) => (
                    <div key={b} className="flex items-start gap-2 text-xs font-mono text-neutral-700">
                      <CheckCircle className="w-4 h-4 text-neutral-900 shrink-0 mt-0.5" />
                      <span>{b}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Persona Benefits Section - GradientCards */}
      <section className="py-24 sm:py-32 px-6 sm:px-10 md:px-16 max-w-7xl mx-auto border-t border-neutral-200">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="text-xs font-mono uppercase tracking-widest text-neutral-500 block mb-2 font-medium">
            Role-Based Impact
          </span>
          <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-tight text-neutral-950 mb-4">
            Engineered for Every Stakeholder
          </h2>
          <p className="text-sm sm:text-base text-neutral-600 font-sans">
            Delivering clarity and velocity for developers, managers, and leadership alike.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8">
          {personas.map((p, idx) => (
            <GradientCard
              key={p.role}
              iconName={p.iconName}
              title={p.role}
              description={p.benefit}
              gradient={idx % 2 === 0 ? "mesh" : "subtle-slate"}
            />
          ))}
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="py-20 px-6 sm:px-10 md:px-16 max-w-5xl mx-auto text-center border-t border-neutral-200">
        <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-tight text-neutral-950 mb-6">
          See Your Codebase Graph in Action
        </h2>
        <p className="text-sm sm:text-base text-neutral-600 max-w-xl mx-auto mb-8 font-sans font-light">
          Set up in less than 2 minutes and experience automated candidate onboarding.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
          <Link
            href="/signup"
            className="inline-flex items-center justify-center gap-3 w-full sm:w-auto bg-neutral-950 hover:bg-neutral-800 text-white font-bold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-transform shadow-sm"
          >
            <span>Get started</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/book-demo"
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto border border-neutral-300 hover:border-neutral-900 bg-white text-neutral-900 font-semibold text-xs uppercase tracking-wider px-8 py-4 rounded-full transition-colors"
          >
            <span>Request Demo</span>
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
