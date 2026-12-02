import { describe, it, expect } from "vitest";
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