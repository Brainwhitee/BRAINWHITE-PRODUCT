// Vitest setup: shared Prisma client for tests with transactional rollback
import { beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { Prisma } from "@prisma/client";

// Tests run only against TEST_DATABASE_URL, never DATABASE_URL. Remote hosts are refused unless the
// run is CI (which uses its own throwaway Postgres service) or explicitly opted in.
const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl) {
  throw new Error(
    "TEST_DATABASE_URL must be set for tests (e.g. a local Docker Postgres). Tests never fall back to DATABASE_URL.",
  );
}
const testDbHost = new URL(testDbUrl).hostname;
const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(testDbHost);
if (!isLocalHost && process.env.CI !== "true" && process.env.ALLOW_REMOTE_TEST_DB !== "true") {
  throw new Error(`Refusing to run tests against non-local database host "${testDbHost}".`);
}
process.env.DATABASE_URL = testDbUrl;

// Prisma loads .env into process.env, so a developer's real keys would otherwise reach tests and
// let them send real email or call paid AI / GitHub APIs. Blank them (empty, not deleted, so a later
// dotenv load cannot refill them). Tests that need a value set their own fake one.
const THIRD_PARTY_SECRETS = [
  "RESEND_API_KEY",
  "NVIDIA_API_KEY",
  "NV_API_KEY",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "GROK_API_KEY",
  "XAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GITHUB_TOKEN",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "GITHUB_APP_SLUG",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "SUPABASE_SERVICE_ROLE_KEY",
];
for (const name of THIRD_PARTY_SECRETS) process.env[name] = "";

export const testDb = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

// Type for transaction client (what $transaction callback receives)
export type TestTransactionClient = Prisma.TransactionClient;

// Helper to run a test inside a rolled-back transaction
// Prisma interactive transactions auto-rollback if an error is thrown
export async function runInTransaction(fn: (tx: TestTransactionClient) => Promise<void>): Promise<void> {
  try {
    await testDb.$transaction(async (tx) => {
      await fn(tx);
      throw new Error("TEST_ROLLBACK_MARKER");
    }, { timeout: 30000 }); // 30 second timeout for tests
  } catch (e: unknown) {
    if (e instanceof Error && e.message === "TEST_ROLLBACK_MARKER") return;
    throw e;
  }
}

// Track created IDs for cleanup (fallback if transaction approach doesn't work)
const createdIds: {
  users: string[];
  orgs: string[];
  authTokens: string[];
  loginAttempts: string[];
  oauthAccounts: string[];
} = {
  users: [],
  orgs: [],
  authTokens: [],
  loginAttempts: [],
  oauthAccounts: [],
};

export function trackCreated(type: keyof typeof createdIds, id: string) {
  createdIds[type].push(id);
}

beforeEach(() => {
  Object.keys(createdIds).forEach((k) => (createdIds[k as keyof typeof createdIds].length = 0));
});

afterEach(async () => {
  if (createdIds.oauthAccounts.length) await testDb.oAuthAccount.deleteMany({ where: { id: { in: createdIds.oauthAccounts } } });
  if (createdIds.authTokens.length) await testDb.authToken.deleteMany({ where: { id: { in: createdIds.authTokens } } });
  if (createdIds.loginAttempts.length) await testDb.loginAttempt.deleteMany({ where: { id: { in: createdIds.loginAttempts } } });
  if (createdIds.users.length) await testDb.user.deleteMany({ where: { id: { in: createdIds.users } } });
  if (createdIds.orgs.length) await testDb.organisation.deleteMany({ where: { id: { in: createdIds.orgs } } });
});

afterAll(async () => {
  await testDb.$disconnect();
});

// Mock console.error to reduce noise in tests
const originalError = console.error;
beforeAll(() => {
  console.error = (...args) => {
    if (args[0]?.includes?.("Prisma") && args[0]?.includes?.("warn")) return;
    originalError.apply(console, args);
  };
});
afterAll(() => {
  console.error = originalError;
});