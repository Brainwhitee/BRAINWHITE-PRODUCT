// Shared helpers for unauthenticated public endpoints (support chat, book-demo).
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { rateLimitDb } from "@/lib/rate-limit";

// Prefers headers set by the platform edge (x-real-ip, x-vercel-forwarded-for) over the
// client-controllable x-forwarded-for. Anything that is not a valid IP shares one bucket.
export function clientIpFromRequest(req: Request): string {
  const candidates = [
    req.headers.get("x-real-ip"),
    req.headers.get("x-vercel-forwarded-for"),
    req.headers.get("x-forwarded-for"),
  ];
  for (const value of candidates) {
    const ip = value?.split(",")[0].trim();
    if (ip && isIP(ip) !== 0) return ip;
  }
  return "unknown";
}

export const MAX_BODY_BYTES = 16 * 1024;

// Returns a 413 response when the declared Content-Length exceeds the cap, otherwise null.
export function rejectOversizedBody(req: Request, maxBytes: number = MAX_BODY_BYTES): NextResponse | null {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared <= maxBytes) return null;
  return NextResponse.json({ error: "Request is too large." }, { status: 413 });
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
