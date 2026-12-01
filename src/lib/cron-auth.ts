import { createHash, timingSafeEqual } from "crypto";
import { cronSecret } from "./config";

export type CronAuthResult = { ok: true } | { ok: false; status: 401 | 503 };

const sha256 = (value: string) => createHash("sha256").update(value).digest();

// Requires `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends when CRON_SECRET is set).
// Fails closed with no detail: 503 when the secret is unset or shorter than 32 chars, 401 otherwise.
// Both sides are hashed first so timingSafeEqual always compares equal-length buffers.
export function verifyCronRequest(req: Request): CronAuthResult {
  const secret = cronSecret();
  if (!secret) return { ok: false, status: 503 };
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return { ok: false, status: 401 };
  return timingSafeEqual(sha256(match[1].trim()), sha256(secret)) ? { ok: true } : { ok: false, status: 401 };
}
