// DB-backed rate limiting + login lockout. No in-process state, so it is correct
// across serverless instances (Vercel) and survives restarts.
//
// Every counter change is a single INSERT ... ON CONFLICT DO UPDATE ... RETURNING statement.
// Postgres takes a row lock for the conflict update, so N parallel requests produce exactly
// N distinct counter values and none can slip under the limit (a read-then-write would).
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db, type DbClient } from "./db";

const DAY_MS = 24 * 60 * 60 * 1000;

// Per-IP budget for OAuth callbacks (GitHub, Google). A real user needs a handful per hour;
// the cap stops one client from minting workspaces with many verified provider accounts.
export const OAUTH_CALLBACK_LIMIT = 20;
export const OAUTH_CALLBACK_WINDOW_MS = 10 * 60 * 1000;

export type LimitResult =
  | { ok: true; remaining: number }
  | { ok: false; retryAfterSeconds: number };

// Prisma stores DateTime as UTC in TIMESTAMP(3) (no time zone). Build the value from epoch
// milliseconds in SQL so the result does not depend on the session TimeZone setting.
const utcTimestamp = (ms: number) =>
  Prisma.sql`(to_timestamp(${ms}::float8 / 1000) AT TIME ZONE 'UTC')`;

// Generic fixed-window counter keyed by an arbitrary string (email, ip, route).
// The window resets atomically inside the same statement once it has elapsed.
export async function rateLimit(
  client: DbClient,
  key: string,
  limit: number,
  windowMs: number
): Promise<LimitResult> {
  await purgeOldAttempts(client);
  const nowMs = Date.now();
  const now = utcTimestamp(nowMs);
  const lockedUntil = utcTimestamp(nowMs + windowMs);
  const expired = Prisma.sql`"LoginAttempt"."windowStartedAt" <= ${utcTimestamp(nowMs - windowMs)}`;
  const rows = await client.$queryRaw<{ failures: number }[]>`
    INSERT INTO "LoginAttempt" ("id", "key", "failures", "windowStartedAt", "lockedUntil", "updatedAt")
    VALUES (${randomUUID()}, ${key}, 1, ${now}, NULL, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = CASE WHEN ${expired} THEN 1 ELSE "LoginAttempt"."failures" + 1 END,
      "windowStartedAt" = CASE WHEN ${expired} THEN ${now} ELSE "LoginAttempt"."windowStartedAt" END,
      "lockedUntil" = CASE
        WHEN ${expired} THEN NULL
        WHEN "LoginAttempt"."failures" + 1 > ${limit}::int THEN ${lockedUntil}
        ELSE "LoginAttempt"."lockedUntil"
      END,
      "updatedAt" = ${now}
    RETURNING "failures"`;
  const failures = rows[0].failures;
  if (failures > limit) {
    return { ok: false, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }
  return { ok: true, remaining: limit - failures };
}

export async function isLockedOut(client: DbClient, key: string): Promise<Date | null> {
  const row = await client.loginAttempt.findUnique({ where: { key } });
  if (!row?.lockedUntil) return null;
  const now = new Date();
  if (row.lockedUntil <= now) {
    // Only drop the row if it is still expired, so a lock renewed in parallel is kept.
    await client.loginAttempt.deleteMany({ where: { key, lockedUntil: { lte: now } } });
    return null;
  }
  return row.lockedUntil;
}

// Called after a failed login: increments the per-email counter and locks after
// `threshold` failures for `lockMs`. Returns the lock expiry when now locked.
export async function recordLoginFailure(
  client: DbClient,
  key: string,
  threshold = 5,
  lockMs = 15 * 60 * 1000
): Promise<Date | null> {
  await purgeOldAttempts(client);
  const nowMs = Date.now();
  const now = utcTimestamp(nowMs);
  const lockedUntilMs = nowMs + lockMs;
  const lock = utcTimestamp(lockedUntilMs);
  const rows = await client.$queryRaw<{ failures: number }[]>`
    INSERT INTO "LoginAttempt" ("id", "key", "failures", "windowStartedAt", "lockedUntil", "updatedAt")
    VALUES (
      ${randomUUID()}, ${key}, 1, ${now},
      CASE WHEN 1 >= ${threshold}::int THEN ${lock} ELSE NULL END,
      ${now}
    )
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = "LoginAttempt"."failures" + 1,
      "lockedUntil" = CASE WHEN "LoginAttempt"."failures" + 1 >= ${threshold}::int THEN ${lock} ELSE NULL END,
      "updatedAt" = ${now}
    RETURNING "failures"`;
  return rows[0].failures >= threshold ? new Date(lockedUntilMs) : null;
}

export type LoginSlot = { ok: true; attempt: number } | { ok: false; lockedUntil: Date };

// Claims one login attempt for `key` BEFORE the password is checked, so parallel guesses cannot
// all pass the lock check. The increment is one INSERT ... ON CONFLICT DO UPDATE statement (Prisma
// native upsert on a single unique field), so each request gets a distinct attempt number.
// Attempts beyond `threshold` are refused without a password check. The slot is released by
// clearLoginFailures on success; a failed check calls lockLoginIfExhausted.
export async function reserveLoginAttempt(
  client: DbClient,
  key: string,
  threshold = 5,
  lockMs = 15 * 60 * 1000
): Promise<LoginSlot> {
  await purgeOldAttempts(client);
  for (let tries = 0; tries < 2; tries++) {
    const now = new Date();
    const row = await client.loginAttempt.upsert({
      where: { key },
      create: { key, failures: 1, windowStartedAt: now },
      update: { failures: { increment: 1 } },
    });
    if (row.lockedUntil && row.lockedUntil > now) return { ok: false, lockedUntil: row.lockedUntil };
    if (row.lockedUntil) {
      // The previous lock has expired: start a fresh streak. Exactly one request wins the reset;
      // the others re-reserve against the reset row.
      const { count } = await client.loginAttempt.updateMany({
        where: { key, lockedUntil: row.lockedUntil },
        data: { failures: 1, lockedUntil: null, windowStartedAt: now },
      });
      if (count === 1) return { ok: true, attempt: 1 };
      continue;
    }
    if (row.failures > threshold) {
      // Over the threshold but unlocked: the request holding the last slot has not called
      // lockLoginIfExhausted yet, or it died before doing so. Set the lock here so the key cannot
      // stay refused with no expiry. Only one caller sets it; the others read the winner's value.
      const lockedUntil = new Date(now.getTime() + lockMs);
      const { count } = await client.loginAttempt.updateMany({
        where: { key, lockedUntil: null },
        data: { lockedUntil },
      });
      if (count === 1) return { ok: false, lockedUntil };
      const current = await client.loginAttempt.findUnique({ where: { key } });
      if (current?.lockedUntil) return { ok: false, lockedUntil: current.lockedUntil };
      // The row was cleared (successful login) or reset in between: reserve again.
      continue;
    }
    return { ok: true, attempt: row.failures };
  }
  return { ok: false, lockedUntil: new Date(Date.now() + lockMs) };
}

// Called after a failed password check that held a reserved slot: locks the key once the
// streak has used up `threshold` attempts. Returns the lock expiry when now locked.
export async function lockLoginIfExhausted(
  client: DbClient,
  key: string,
  threshold = 5,
  lockMs = 15 * 60 * 1000
): Promise<Date | null> {
  const lockedUntil = new Date(Date.now() + lockMs);
  const { count } = await client.loginAttempt.updateMany({
    where: { key, failures: { gte: threshold }, lockedUntil: null },
    data: { lockedUntil },
  });
  return count === 1 ? lockedUntil : null;
}

// Called after a successful login so one bad streak cannot lock out a real user.
export async function clearLoginFailures(client: DbClient, key: string) {
  await client.loginAttempt.deleteMany({ where: { key } });
}

// Keep the table bounded without a separate scheduler: drop rows untouched for a day.
// Run probabilistically (1%) to avoid connection pool pressure under load.
async function purgeOldAttempts(client: DbClient) {
  if (Math.random() > 0.01) return;
  await client.loginAttempt.deleteMany({
    where: { windowStartedAt: { lt: new Date(Date.now() - DAY_MS) } },
  });
}

// ---------- Convenience wrappers on the default client (used by route handlers) ----------

export const rateLimitDb = (key: string, limit: number, windowMs: number) =>
  rateLimit(db, key, limit, windowMs);
export const isLockedOutDb = (key: string) => isLockedOut(db, key);
export const recordLoginFailureDb = (key: string) => recordLoginFailure(db, key);
export const clearLoginFailuresDb = (key: string) => clearLoginFailures(db, key);
