import { describe, it, expect, afterEach } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import {
  rateLimit,
  recordLoginFailure,
  clearLoginFailures,
  isLockedOut,
  reserveLoginAttempt,
  lockLoginIfExhausted,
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

  it("reserveLoginAttempt hands out distinct attempt numbers to parallel callers", async () => {
    const key = `test-reserve-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    try {
      const slots = await Promise.all(Array.from({ length: 8 }, () => reserveLoginAttempt(testDb, key, 5, 60 * 1000)));
      const granted = slots.flatMap((s) => (s.ok ? [s.attempt] : []));
      expect(granted.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
      expect(slots.filter((s) => !s.ok)).toHaveLength(3);
    } finally {
      await testDb.loginAttempt.deleteMany({ where: { key } });
    }
  });

  it("lockLoginIfExhausted locks only once the threshold is used, and an expired lock starts a new streak", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key = `test-reserve-lock-${Date.now()}`;
      for (let i = 0; i < 4; i++) {
        expect((await reserveLoginAttempt(tx, key, 5, 60 * 1000)).ok).toBe(true);
        expect(await lockLoginIfExhausted(tx, key, 5, 60 * 1000)).toBeNull();
      }
      expect(await reserveLoginAttempt(tx, key, 5, 60 * 1000)).toEqual({ ok: true, attempt: 5 });
      expect(await lockLoginIfExhausted(tx, key, 5, 60 * 1000)).not.toBeNull();
      expect((await reserveLoginAttempt(tx, key, 5, 60 * 1000)).ok).toBe(false);

      await tx.loginAttempt.update({ where: { key }, data: { lockedUntil: new Date(Date.now() - 1000) } });
      expect(await reserveLoginAttempt(tx, key, 5, 60 * 1000)).toEqual({ ok: true, attempt: 1 });
      const row = await tx.loginAttempt.findUnique({ where: { key } });
      expect(row).toMatchObject({ failures: 1, lockedUntil: null });
    });
  });

  it("sets an expiring lock when the slot holder died before lockLoginIfExhausted, so the key is not refused forever", async () => {
    await runInTransaction(async (tx: TestTransactionClient) => {
      const key = `test-reserve-orphan-${Date.now()}`;
      // Five slots are claimed; the fifth request crashes before calling lockLoginIfExhausted.
      for (let i = 0; i < 5; i++) expect((await reserveLoginAttempt(tx, key, 5, 60 * 1000)).ok).toBe(true);
      expect((await tx.loginAttempt.findUnique({ where: { key } }))?.lockedUntil).toBeNull();

      const refused = await reserveLoginAttempt(tx, key, 5, 60 * 1000);
      expect(refused.ok).toBe(false);
      const row = await tx.loginAttempt.findUnique({ where: { key } });
      expect(row?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
      if (!refused.ok) expect(refused.lockedUntil.getTime()).toBe(row!.lockedUntil!.getTime());

      // A second refusal reports the same lock instead of extending it.
      const again = await reserveLoginAttempt(tx, key, 5, 60 * 1000);
      if (again.ok) throw new Error("expected refusal");
      expect(again.lockedUntil.getTime()).toBe(row!.lockedUntil!.getTime());

      // Once that lock expires the next attempt starts a fresh streak.
      await tx.loginAttempt.update({ where: { key }, data: { lockedUntil: new Date(Date.now() - 1000) } });
      expect(await reserveLoginAttempt(tx, key, 5, 60 * 1000)).toEqual({ ok: true, attempt: 1 });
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
