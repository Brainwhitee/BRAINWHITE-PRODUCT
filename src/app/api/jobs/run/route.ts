import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runDueJobs } from "@/lib/jobs/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Durable job runner entry point. Authenticated only by CRON_SECRET (middleware lets this exact path through
// without a session). Starts no new job in the last ~30s of the budget; a job cut off by a platform timeout is
// taken over by the next invocation once its lease expires.
const BUDGET_MS = 270_000;
const MAX_JOBS = 20;

async function run(req: Request) {
  const auth = verifyCronRequest(req);
  if (!auth.ok) return NextResponse.json({ ok: false }, { status: auth.status });
  try {
    const summary = await runDueJobs({ budgetMs: BUDGET_MS, maxJobs: MAX_JOBS });
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("[jobs-run] failed", e instanceof Error ? e.name : "unknown error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

// Vercel Cron issues GET; POST is allowed for external schedulers.
export const GET = run;
export const POST = run;
