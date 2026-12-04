// Environment for the Playwright e2e suite. Shared by playwright.config.ts (web server env) and the
// fixtures (direct Prisma access). The suite only ever talks to TEST_DATABASE_URL on a local host,
// mirroring scripts/ops/test-db.ps1. DATABASE_URL from .env is never read.
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "..");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
export const E2E_BASE_URL = `http://localhost:${E2E_PORT}`;

function parseEnvFile(file: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    out.set(m[1], m[2].trim().replace(/^["']|["']$/g, ""));
  }
  return out;
}

// TEST_DATABASE_URL from .env (local runs). CI has no .env and sets TEST_DATABASE_URL in the job env.
export function testDatabaseUrl(): string {
  const fromFile = parseEnvFile(path.join(ROOT, ".env")).get("TEST_DATABASE_URL");
  const url = fromFile || process.env.TEST_DATABASE_URL || "";
  if (!url) throw new Error("TEST_DATABASE_URL is not set in .env. The e2e suite never falls back to DATABASE_URL.");
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid URL");
  }
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing: TEST_DATABASE_URL host '${host}' is not local`);
  return url;
}

// Every key named in .env or .env.example is blanked for the web server, so no AI, email, GitHub,
// OAuth, analytics or Supabase key reaches it. Next.js does not override a variable that is already
// set (even to ""), so the blank values win over the .env file. Only the values below are real.
export function webServerEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const file of [".env", ".env.example"]) {
    for (const key of parseEnvFile(path.join(ROOT, file)).keys()) env[key] = "";
  }
  for (const key of Object.keys(process.env)) {
    if (/(_API_KEY|_SECRET|_TOKEN|_CLIENT_ID)$/.test(key) || key.startsWith("NEXT_PUBLIC_")) env[key] = "";
  }
  const dbUrl = testDatabaseUrl();
  return {
    ...env,
    DATABASE_URL: dbUrl,
    TEST_DATABASE_URL: dbUrl,
    APP_URL: E2E_BASE_URL,
    // Fixed throwaway key: production mode requires one; nothing encrypted by the suite must outlive it.
    ENCRYPTION_KEY: "e2e0".repeat(16),
    DISABLE_SCHEDULER: "true",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}
