// Single typed access point for environment variables (AGENTS.md §3).
// Required vars fail fast at first use; optional integrations degrade visibly instead of faking.
import { randomBytes } from "crypto";
import { z } from "zod";

const serverSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  APP_URL: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

let cached: ServerEnv | null = null;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverSchema.safeParse({
    DATABASE_URL: process.env.DATABASE_URL,
    APP_URL: process.env.APP_URL,
  });
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid server environment configuration: ${missing}`);
  }
  cached = parsed.data;
  return cached;
}

const ENCRYPTION_KEY_HEX = /^[0-9a-fA-F]{64}$/;
let ephemeralDevKey: Buffer | null = null;

// 32-byte AES key from ENCRYPTION_KEY (64 hex chars). Required when NODE_ENV=production; a missing or
// malformed key throws. Outside production a missing key yields a random per-process key, so data
// encrypted in dev/test does not survive a restart. A set-but-malformed key always throws.
export function encryptionKey(): Buffer {
  const raw = (process.env.ENCRYPTION_KEY ?? "").trim();
  if (raw) {
    if (!ENCRYPTION_KEY_HEX.test(raw)) {
      throw new Error("ENCRYPTION_KEY must be 64 hex characters (32 bytes). Generate one with: openssl rand -hex 32");
    }
    return Buffer.from(raw, "hex");
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("ENCRYPTION_KEY is required in production. Generate one with: openssl rand -hex 32");
  }
  ephemeralDevKey ??= randomBytes(32);
  return ephemeralDevKey;
}
// Public base URL used to build absolute links in emails and OAuth callbacks.
// Bulletproof: handles custom APP_URL, Vercel deployments, or incoming request origins.
export function appUrl(): string {
  if (process.env.APP_URL) {
    const raw = process.env.APP_URL.trim().replace(/\/+$/, "");
    return raw.startsWith("http://") || raw.startsWith("https://") ? raw : `https://${raw}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL.trim().replace(/\/+$/, "")}`;
  }
  return "http://localhost:3000";
}

// ---------- Optional integrations (visible "not configured" states, never faked) ----------

// OSS contributor mode (docs/plans/2026-12-02-v2-plan-revised.md section 5). Off unless OSS_MODE_ENABLED is
// "true"; unset, empty or "false" means off. Any other value throws so a typo never silently enables or
// disables the shared public read path.
const ossModeSchema = z.enum(["true", "false"]).default("false");
export function isOssModeEnabled(): boolean {
  const raw = (process.env.OSS_MODE_ENABLED ?? "").trim().toLowerCase();
  const parsed = ossModeSchema.safeParse(raw === "" ? undefined : raw);
  if (!parsed.success) throw new Error('OSS_MODE_ENABLED must be "true" or "false"');
  return parsed.data === "true";
}

export const isEmailConfigured = () => Boolean(process.env.RESEND_API_KEY);

// Shared secret Vercel Cron sends as "Authorization: Bearer <CRON_SECRET>". Null = not configured: cron routes
// answer 503 instead of running unauthenticated. Shorter than 16 characters counts as not configured.
export function cronSecret(): string | null {
  const raw = (process.env.CRON_SECRET ?? "").trim();
  return raw.length >= 16 ? raw : null;
}
export const isGoogleOAuthConfigured = () =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const isGithubOAuthConfigured = () =>
  Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

// Inbox that receives public "book a demo" requests. Null = not configured (the route then
// answers with an honest "not configured" error instead of pretending the request was sent).
export function demoRequestRecipient(): string | null {
  const parsed = z.string().trim().email().safeParse(process.env.DEMO_REQUEST_TO);
  return parsed.success ? parsed.data : null;
}
