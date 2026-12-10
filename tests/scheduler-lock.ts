import { afterAll, beforeAll } from "vitest";
import { testDb } from "./setup";

// The scheduler (runJobs() with no org) touches every organisation in the shared test database, so a file that
// runs it cannot overlap with a file that asserts another organisation was left alone or counts its own alerts.
// Calling this at the top of such a file holds a Postgres transaction-level advisory lock for the whole file, which
// serialises these files across vitest workers. All other test files still run in parallel.
const SCHEDULER_LOCK_KEY = 4_270_001;
const MAX_FILE_MS = 600_000;

export function serialiseWithScheduler() {
  let release = () => {};
  let held: Promise<unknown> = Promise.resolve();

  beforeAll(async () => {
    let acquired = () => {};
    const ready = new Promise<void>((resolve) => (acquired = resolve));
    const done = new Promise<void>((resolve) => (release = resolve));
    held = testDb.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SCHEDULER_LOCK_KEY}::bigint)`;
        acquired();
        await done;
      },
      { maxWait: MAX_FILE_MS, timeout: MAX_FILE_MS },
    );
    // If the transaction fails before the lock is taken, surface that error instead of waiting forever.
    await Promise.race([ready, held]);
  }, MAX_FILE_MS);

  afterAll(async () => {
    release();
    await held;
  });
}
