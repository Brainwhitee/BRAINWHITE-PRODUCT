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

export type JsonBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: string };

const invalidJson = (): JsonBodyResult => ({
  ok: false,
  status: 400,
  error: "Invalid JSON body.",
});

const oversizedJson = (): JsonBodyResult => ({
  ok: false,
  status: 413,
  error: "Request is too large.",
});

// Reads at most maxBytes from the actual stream, so chunked requests without a
// Content-Length header are capped too. Never buffers an unbounded body.
export async function readJsonBody(
  req: Request,
  maxBytes: number = MAX_BODY_BYTES
): Promise<JsonBodyResult> {
  const declaredHeader = req.headers.get("content-length");
  if (declaredHeader !== null) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      if (req.body) await req.body.cancel().catch(() => undefined);
      return oversizedJson();
    }
  }
  if (!req.body) return invalidJson();

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return oversizedJson();
      }
      chunks.push(value);
    }
  } catch {
    return invalidJson();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return invalidJson();
  }
}

export async function readJson(req: Request): Promise<unknown | undefined> {
  const result = await readJsonBody(req);
  return result.ok ? result.data : undefined;
}
