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

// ---------- Repository import limits (all optional, defaults keep one import inside a serverless function) ----------

const MB = 1024 * 1024;
const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);
const importLimitsSchema = z.object({
  REPO_IMPORT_MAX_REPO_MB: positiveInt(300),
  REPO_IMPORT_MAX_EXTRACT_MB: positiveInt(500),
  REPO_IMPORT_MAX_ENTRIES: positiveInt(20_000),
  REPO_IMPORT_MAX_FILES: positiveInt(8_000),
});

export type RepoImportLimits = {
  maxRepoBytes: number; // GitHub-reported repository size, checked before download
  maxExtractBytes: number; // total uncompressed bytes taken out of the tarball
  maxEntries: number; // tar entries (files, folders, links)
  maxFiles: number; // files kept for indexing after filtering
};

// Read on every call (cheap) so tests and operators can change limits without a restart. A set but invalid value
// throws instead of silently falling back to the default.
export function repoImportLimits(): RepoImportLimits {
  const blankToUndefined = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);
  const parsed = importLimitsSchema.safeParse({
    REPO_IMPORT_MAX_REPO_MB: blankToUndefined(process.env.REPO_IMPORT_MAX_REPO_MB),
    REPO_IMPORT_MAX_EXTRACT_MB: blankToUndefined(process.env.REPO_IMPORT_MAX_EXTRACT_MB),
    REPO_IMPORT_MAX_ENTRIES: blankToUndefined(process.env.REPO_IMPORT_MAX_ENTRIES),
    REPO_IMPORT_MAX_FILES: blankToUndefined(process.env.REPO_IMPORT_MAX_FILES),
  });
  if (!parsed.success) {
    const bad = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid repository import limits: ${bad}`);
  }
  const e = parsed.data;
  return {
    maxRepoBytes: e.REPO_IMPORT_MAX_REPO_MB * MB,
    maxExtractBytes: e.REPO_IMPORT_MAX_EXTRACT_MB * MB,
    maxEntries: e.REPO_IMPORT_MAX_ENTRIES,
    maxFiles: e.REPO_IMPORT_MAX_FILES,
  };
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
export const isGoogleOAuthConfigured = () =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const isGithubOAuthConfigured = () =>
  Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

// AI summary budget per full repository sync. MAX_LLM_MODULE_SUMMARIES caps module summaries (largest and most
// connected modules first); MAX_LLM_SUMMARIES is the hard cap on all summary calls in one sync (modules + repository).
// Unset = default; a set value that is not a whole number in range throws, so a typo is visible instead of silently ignored.
function intFromEnv(name: string, fallback: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = z.coerce.number().int().min(0).max(max).safeParse(raw);
  if (!parsed.success) throw new Error(`${name} must be a whole number between 0 and ${max}`);
  return parsed.data;
}
export const maxLlmSummaries = () => intFromEnv("MAX_LLM_SUMMARIES", 26, 500);
export const maxLlmModuleSummaries = () => intFromEnv("MAX_LLM_MODULE_SUMMARIES", 25, 500);

export const CRON_SECRET_MIN_LENGTH = 32;
// Shared secret for scheduled endpoints (/api/cron/* and /api/jobs/run). Unset or shorter than 32 chars
// counts as not configured, so those endpoints fail closed.
export function cronSecret(): string | null {
  const raw = (process.env.CRON_SECRET ?? "").trim();
  return raw.length >= CRON_SECRET_MIN_LENGTH ? raw : null;
}
export const isCronConfigured = () => cronSecret() !== null;

// Handout file storage. STORAGE_DRIVER defaults to "local" outside production and "vercel-blob" in
// production; "local" is refused in production (Vercel's disk is read-only and per-instance). A missing
// BLOB_READ_WRITE_TOKEN is a visible "not configured" state, never a fake success.
export type StorageConfig =
  | { ok: true; driver: "local" }
  | { ok: true; driver: "vercel-blob"; token: string }
  | { ok: false; reason: string };

export function storageConfig(): StorageConfig {
  const isProd = process.env.NODE_ENV === "production";
  const raw = (process.env.STORAGE_DRIVER ?? "").trim();
  const parsed = z.enum(["local", "vercel-blob"]).safeParse(raw || (isProd ? "vercel-blob" : "local"));
  if (!parsed.success) return { ok: false, reason: `STORAGE_DRIVER must be "local" or "vercel-blob", got "${raw}"` };
  if (parsed.data === "local") {
    return isProd ? { ok: false, reason: "STORAGE_DRIVER=local is not allowed in production" } : { ok: true, driver: "local" };
  }
  const token = (process.env.BLOB_READ_WRITE_TOKEN ?? "").trim();
  return token ? { ok: true, driver: "vercel-blob", token } : { ok: false, reason: "BLOB_READ_WRITE_TOKEN is not set" };
}
// Inbox that receives public "book a demo" requests. Null = not configured (the route then
// answers with an honest "not configured" error instead of pretending the request was sent).
export function demoRequestRecipient(): string | null {
  const parsed = z.string().trim().email().safeParse(process.env.DEMO_REQUEST_TO);
  return parsed.success ? parsed.data : null;
}
