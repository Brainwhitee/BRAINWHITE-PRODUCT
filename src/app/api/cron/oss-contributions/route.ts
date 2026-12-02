import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { cronSecret, isOssModeEnabled } from "@/lib/config";
import { refreshContributionStatuses } from "@/lib/domain/contributions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH_SIZE = 50;
const MAX_BATCHES = 10; // at most 500 PRs per run; the rest wait for the next run
const TIME_BUDGET_MS = 45_000; // stop starting new batches well before maxDuration

// Hashing both sides first gives equal-length buffers, so the comparison is constant-time whatever the input length.
function bearerMatches(header: string | null, secret: string): boolean {
  const m = header?.match(/^Bearer (.+)$/);
  if (!m) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(m[1]), digest(secret));
}

// Vercel Cron: polls GitHub for the status of open contribution PRs (OSS mode) with each contributor's own token.
export async function GET(req: NextRequest) {
  const secret = cronSecret();
  if (!secret) return NextResponse.json({ error: "cron not configured" }, { status: 503 });
  if (!bearerMatches(req.headers.get("authorization"), secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isOssModeEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });

  const started = Date.now();
  const staleBefore = new Date(started);
  const total = { batches: 0, checked: 0, changed: 0, failed: 0, hasMore: false };
  do {
    const r = await refreshContributionStatuses(db, { staleBefore, batchSize: BATCH_SIZE });
    total.batches++;
    total.checked += r.checked;
    total.changed += r.changed;
    total.failed += r.failed;
    total.hasMore = r.hasMore;
  } while (total.hasMore && total.batches < MAX_BATCHES && Date.now() - started < TIME_BUDGET_MS);
  return NextResponse.json(total);
}
