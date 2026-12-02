import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";
import { rateLimitDb } from "@/lib/rate-limit";
import { readablePublicRepo } from "@/lib/domain/oss-explore";
import { OSS_CHAT_DAILY_LIMIT, answerPublicQuestion } from "@/lib/domain/oss-chat";

const DAY_MS = 24 * 60 * 60 * 1000;
const body = z.object({
  repoId: z.string().trim().min(1).max(64),
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(6).default([]),
});

// Grounded questions about one shared public repo. Login required; 50 questions per user per rolling day.
export async function POST(req: NextRequest) {
  if (!isOssModeEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const me = await getUser();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Ask a question of up to 2000 characters." }, { status: 400 });
  const repo = await readablePublicRepo(db, me, parsed.data.repoId);
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const limit = await rateLimitDb(`oss:chat:${me.id}`, OSS_CHAT_DAILY_LIMIT, DAY_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: `You have reached ${OSS_CHAT_DAILY_LIMIT} questions for today. Try again tomorrow.` },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }
  return NextResponse.json(await answerPublicQuestion(repo, parsed.data.question, parsed.data.history));
}
