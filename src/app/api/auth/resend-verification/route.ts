import { NextRequest, NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isEmailConfigured } from "@/lib/config";
import { issueEmailVerification } from "@/lib/domain/auth";
import { EMAIL_NOT_CONFIGURED_MESSAGE } from "@/lib/verification-banner";
import { clientIpFromRequest } from "@/lib/public-form";
import { rateLimitDb } from "@/lib/rate-limit";

const WINDOW_MS = 60 * 60 * 1000;
const PER_IP_LIMIT = 10;
const PER_USER_LIMIT = 3;

const tooMany = (retryAfterSeconds: number) =>
  NextResponse.json(
    { error: "Too many verification emails requested. Please try again later." },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );

export async function POST(req: NextRequest) {
  const ipLimit = await rateLimitDb(`verify-resend:ip:${clientIpFromRequest(req)}`, PER_IP_LIMIT, WINDOW_MS);
  if (!ipLimit.ok) return tooMany(ipLimit.retryAfterSeconds);

  const user = await getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const userLimit = await rateLimitDb(`verify-resend:user:${user.id}`, PER_USER_LIMIT, WINDOW_MS);
  if (!userLimit.ok) return tooMany(userLimit.retryAfterSeconds);

  if (!isEmailConfigured()) {
    return NextResponse.json({ error: EMAIL_NOT_CONFIGURED_MESSAGE }, { status: 503 });
  }

  const sent = await issueEmailVerification(db, user.id);
  if (!sent) {
    return NextResponse.json(
      { error: "A verification email could not be sent. Your email may already be verified, or email is not configured." },
      { status: 400 }
    );
  }

  return NextResponse.json({ success: true });
}