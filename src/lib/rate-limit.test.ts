import { describe, it, expect, afterEach } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import {
  rateLimit,
  recordLoginFailure,
  clearLoginFailures,
  isLockedOut,
} from "@/lib/rate-limit";

describe("Rate limiting", () => {
  it("allows requests within limit", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key = `test-rl-${Date.now()}`;
      for (let i = 0; i < 5; i++) {
        const result = await rateLimit(tx, key, 10, 60 * 1000);
        expect(result.ok).toBe(true);
      }
    });
  });

  it("blocks after exceeding limit", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key = `test-rl-block-${Date.now()}`;
      for (let i = 0; i < 10; i++) {
        await rateLimit(tx, key, 5, 60 * 1000);
      }
      const result = await rateLimit(tx, key, 5, 60 * 1000);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.retryAfterSeconds).toBeGreaterThan(0);
    });
  });

  it("recordLoginFailure locks after threshold", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key = `test-rl-lock-${Date.now()}`;
      for (let i = 0; i < 4; i++) {
        const locked = await recordLoginFailure(tx, key, 5, 60 * 1000);
        expect(locked).toBeNull();
      }
      const locked = await recordLoginFailure(tx, key, 5, 60 * 1000);
      expect(locked).not.toBeNull();
      expect(locked!.getTime()).toBeGreaterThan(Date.now());
    });
  });

  it("clearLoginFailures removes lockout", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key = `test-rl-clear-${Date.now()}`;
      await recordLoginFailure(tx, key, 5, 60 * 1000);
      await recordLoginFailure(tx, key, 5, 60 * 1000);
      await recordLoginFailure(tx, key, 5, 60 * 1000);
      await recordLoginFailure(tx, key, 5, 60 * 1000);
      await recordLoginFailure(tx, key, 5, 60 * 1000);
      let locked = await isLockedOut(tx, key);
      expect(locked).not.toBeNull();
      await clearLoginFailures(tx, key);
      locked = await isLockedOut(tx, key);
      expect(locked).toBeNull();
    });
  });

  it("different keys are independent", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key1 = `test-ind-${Date.now()}-1`;
      const key2 = `test-ind-${Date.now()}-2`;
      for (let i = 0; i < 5; i++) await rateLimit(tx, key1, 3, 60 * 1000);
      const r1 = await rateLimit(tx, key1, 3, 60 * 1000);
      const r2 = await rateLimit(tx, key2, 3, 60 * 1000);
      expect(r1.ok).toBe(false);
      expect(r2.ok).toBe(true);
    });
  });
});
// Concurrency cases run on the shared client, not inside one transaction: a single
// interactive transaction serializes its queries and would hide the race.
describe("Rate limiting under concurrency (real Postgres)", () => {
  const run = Math.random().toString(36).slice(2, 10);
  const keys: string[] = [];
  const key = (tag: string) => {
    const k = `test-conc-${run}-${tag}`;
    keys.push(k);
    return k;
  };

  afterEach(async () => {
    await testDb.loginAttempt.deleteMany({ where: { key: { in: keys } } });
    keys.length = 0;
  });

  it("20 parallel calls never let more than `limit` through", async () => {
    const k = key("burst");
    const results = await Promise.all(
      Array.from({ length: 20 }, () => rateLimit(testDb, k, 5, 60 * 1000))
    );
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    const remaining = results.flatMap((r) => (r.ok ? [r.remaining] : [])).sort();
    expect(remaining).toEqual([0, 1, 2, 3, 4]);
    const row = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: k } });
    expect(row.failures).toBe(20);
    expect(row.lockedUntil).not.toBeNull();
  });

  it("lockout triggers exactly at the threshold under concurrency", async () => {
    const k = key("lock");
    const locks = await Promise.all(
      Array.from({ length: 5 }, () => recordLoginFailure(testDb, k, 5, 60 * 1000))
    );
    expect(locks.filter((l) => l !== null)).toHaveLength(1);
    const row = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: k } });
    expect(row.failures).toBe(5);
    expect(await isLockedOut(testDb, k)).not.toBeNull();

    const more = await Promise.all(
      Array.from({ length: 15 }, () => recordLoginFailure(testDb, k, 5, 60 * 1000))
    );
    expect(more.every((l) => l !== null)).toBe(true);
    const after = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: k } });
    expect(after.failures).toBe(20);
  });

  it("stays below the threshold when parallel failures are fewer than it", async () => {
    const k = key("below");
    const locks = await Promise.all(
      Array.from({ length: 4 }, () => recordLoginFailure(testDb, k, 5, 60 * 1000))
    );
    expect(locks.every((l) => l === null)).toBe(true);
    expect(await isLockedOut(testDb, k)).toBeNull();
  });

  it("resets the window once it has elapsed, also under concurrency", async () => {
    const k = key("window");
    for (let i = 0; i < 4; i++) await rateLimit(testDb, k, 3, 60 * 1000);
    expect((await rateLimit(testDb, k, 3, 60 * 1000)).ok).toBe(false);

    // Move the window start into the past instead of sleeping.
    await testDb.loginAttempt.update({
      where: { key: k },
      data: { windowStartedAt: new Date(Date.now() - 61 * 1000) },
    });
    const results = await Promise.all(
      Array.from({ length: 10 }, () => rateLimit(testDb, k, 3, 60 * 1000))
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    const row = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: k } });
    expect(row.failures).toBe(10);
    expect(Math.abs(row.windowStartedAt.getTime() - Date.now())).toBeLessThan(10 * 1000);
  });

  it("stores timestamps in UTC so lock expiry matches the JS clock", async () => {
    const k = key("utc");
    const before = Date.now();
    const lockedUntil = await recordLoginFailure(testDb, k, 1, 60 * 1000);
    const row = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: k } });
    expect(lockedUntil).not.toBeNull();
    expect(Math.abs(row.lockedUntil!.getTime() - lockedUntil!.getTime())).toBeLessThan(5);
    expect(Math.abs(row.windowStartedAt.getTime() - before)).toBeLessThan(5 * 1000);
  });
});
