import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Scheduled tick: deadline reminders, overdue alerts, weekly and final reports.
// Authenticated only by CRON_SECRET (middleware lets this exact path through without a session).
async function tick(req: Request) {
  const auth = verifyCronRequest(req);
  if (!auth.ok) return NextResponse.json({ ok: false }, { status: auth.status });
  try {
    const { runJobs } = await import("@/lib/domain/reports");
    const out = await runJobs();
    if (out.failed > 0) return NextResponse.json({ ok: false, partial: true, failed: out.failed }, { status: 500 });
    return NextResponse.json({ ok: true, ranAt: new Date().toISOString() });
  } catch (e) {
    console.error("[cron-tick] failed", e instanceof Error ? e.name : "unknown error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

// Vercel Cron issues GET; POST is allowed for external schedulers.
export const GET = tick;
export const POST = tick;
