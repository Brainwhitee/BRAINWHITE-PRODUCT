// Node-only startup work. Kept out of instrumentation.ts so the edge bundle never sees fs/crypto/prisma imports.
import { STALE_SYNC_MS } from "./lib/analyser/constants";
import { encryptionKey } from "./lib/config";

// In-process scheduler (PLT-08 MVP). Runs deadline checks and report generation every 15 minutes.
// Replace with a real queue (BullMQ/Temporal) when you need multiple instances.
export async function registerNode() {
  // Fail fast: in production a missing or malformed ENCRYPTION_KEY aborts startup.
  encryptionKey();
  await recoverStaleSyncs();
  if (process.env.DISABLE_SCHEDULER === "true") return;
  const g = globalThis as unknown as { __brainwhiteTimer?: NodeJS.Timeout };
  if (g.__brainwhiteTimer) return;
  g.__brainwhiteTimer = setInterval(async () => {
    try {
      const { runJobs } = await import("./lib/domain/reports");
      await runJobs();
    } catch (e) {
      console.error("[scheduler]", e);
    }
  }, 15 * 60 * 1000);
}

// A restart mid-sync leaves repos on RUNNING forever. Only syncs older than STALE_SYNC_MS are failed, so with a
// shared database a teammate's live sync is never killed by your server starting. Chunked imports still owned by a
// queued or running job are skipped: they legitimately run longer (src/lib/domain/repo-sync.ts).
async function recoverStaleSyncs() {
  try {
    const { db } = await import("./lib/db");
    const { failStaleSyncRuns } = await import("./lib/domain/repo-sync");
    await failStaleSyncRuns(db, new Date(Date.now() - STALE_SYNC_MS));
  } catch (e) {
    console.error("[recover-syncs]", e);
  }
}