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

// OSS caps. Unset or empty uses the default; anything that is not a positive whole number throws.
function positiveIntEnv(name: string, fallback: number): number {
  const raw = (process.env[name] ?? "").trim();
  if (raw === "") return fallback;
  const parsed = z.coerce.number().int().positive().max(1_000_000).safeParse(raw);
  if (!parsed.success) throw new Error(`${name} must be a positive whole number`);
  return parsed.data;
}
/** Largest public repo (GitHub's reported size, in MB) that may be added to the shared index. Default 300. */
export const ossMaxRepoMb = () => positiveIntEnv("OSS_MAX_REPO_MB", 300);
/** New shared public repos accepted per rolling 24 hours, across all users. Default 50. */
export const ossDailyNewRepos = () => positiveIntEnv("OSS_DAILY_NEW_REPOS", 50);
/** OSS chat questions answered per UTC day across all users (the global AI budget). Default 2000. */
export const ossChatDailyMax = () => positiveIntEnv("OSS_CHAT_DAILY_MAX", 2000);

export const isEmailConfigured = () => Boolean(process.env.RESEND_API_KEY);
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
