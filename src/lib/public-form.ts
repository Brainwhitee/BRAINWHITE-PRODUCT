// Shared helpers for unauthenticated public endpoints (support chat, book-demo).
import { NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit";

export function clientIpFromRequest(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip");
  return (forwarded ?? "unknown").split(",")[0].trim().slice(0, 64) || "unknown";
}

// Returns a 429 response when the per-IP budget for `scope` is exhausted, otherwise null.
export async function enforceIpRateLimit(
  req: Request,
  scope: string,
  limit: number,
  windowMs: number
): Promise<NextResponse | null> {
  const result = await rateLimitDb(`${scope}:ip:${clientIpFromRequest(req)}`, limit, windowMs);
  if (result.ok) return null;
  return NextResponse.json(
    { error: "Too many requests. Please try again later." },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } }
  );
}

export async function readJson(req: Request): Promise<unknown | undefined> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}
