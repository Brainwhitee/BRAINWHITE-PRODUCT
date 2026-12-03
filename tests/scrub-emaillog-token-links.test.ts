import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "./setup";
import { newToken } from "@/lib/crypto";
import { redactTokens } from "@/lib/mailer";

// Executes prisma/sql/scrub-emaillog-token-links.sql on the local test database only.
// The script's UPDATE is table-wide by design. To keep other test files' rows (and leftovers from older
// runs) out of it, each test creates a TEMP table named "EmailLog" inside a rolled-back transaction.
// Postgres resolves the unqualified name in the script to the temp table first (pg_temp is searched
// before public), so the real public."EmailLog" table is never read or written.
// BEGIN/COMMIT are not sent: the test transaction plays that role and is always rolled back.

const sqlFile = path.join(__dirname, "..", "prisma", "sql", "scrub-emaillog-token-links.sql");
const statements = fs
  .readFileSync(sqlFile, "utf8")
  .split(/\r?\n/)
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n")
  .split(/;\s*(?:\n|$)/)
  .map((s) => s.trim())
  .filter(Boolean);
const kind = (s: string) => s.split(/\s+/)[0].toUpperCase();
const [previewSql, , updateSql, checkSql] = statements;

const count = async (tx: TestTransactionClient, sql: string) => {
  const rows = await tx.$queryRawUnsafe<Record<string, bigint>[]>(sql);
  return Number(Object.values(rows[0])[0]);
};

async function shadowEmailLog(tx: TestTransactionClient) {
  await tx.$executeRawUnsafe(`CREATE TEMP TABLE "EmailLog" (LIKE public."EmailLog" INCLUDING DEFAULTS) ON COMMIT DROP`);
}

async function insert(tx: TestTransactionClient, bodies: string[]) {
  const ids = bodies.map((_, i) => `scrub-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`);
  for (const [i, body] of bodies.entries()) {
    await tx.$executeRaw`INSERT INTO "EmailLog" (id, "orgId", "to", subject, body, status) VALUES (${ids[i]}, 'org-scrub-test', 'person@example.com', 'Subject', ${body}, 'SENT')`;
  }
  return ids;
}

const bodiesById = async (tx: TestTransactionClient, ids: string[]) => {
  const rows = await tx.$queryRaw<{ id: string; body: string }[]>`SELECT id, body FROM "EmailLog" WHERE id = ANY(${ids})`;
  return new Map(rows.map((r) => [r.id, r.body]));
};

describe("scrub-emaillog-token-links.sql", () => {
  it("has a preview SELECT, then BEGIN, UPDATE, a check SELECT and COMMIT, and says who runs it", () => {
    expect(statements.map(kind)).toEqual(["SELECT", "BEGIN", "UPDATE", "SELECT", "COMMIT"]);
    expect(fs.readFileSync(sqlFile, "utf8")).toContain(
      "Founder runs this manually on production after backup; agents never run it",
    );
  });

  it("redacts stored token links exactly like redactTokens(), and a second run changes nothing", async () => {
    const t = Array.from({ length: 6 }, () => newToken());
    const withTokens = [
      `Sign up: https://app.example.com/invite/${t[0]}\n\nThanks`,
      `<a href="https://app.example.com/invite/${t[1]}">Accept</a> or copy https://app.example.com/invite/${t[1]}`,
      `<a href="https://app.example.com/reset-password?token=${t[2]}">Reset</a>`,
      `https://app.example.com/verify-email?email=a%40b.test&amp;token=${t[3]}&amp;next=%2Flearn`,
      `https://app.example.com/verify-email?a=1&TOKEN=${t[4]}#top`,
      `Open https://app.example.com/invite/${t[5]}?ref=mail#start now`,
    ];
    const untouched = [
      redactTokens(`Already scrubbed https://app.example.com/invite/${newToken()} and ?token=${newToken()}`),
      "Your weekly report is ready: https://app.example.com/reports/abc?tab=summary",
    ];

    await runInTransaction(async (tx) => {
      await shadowEmailLog(tx);
      const ids = await insert(tx, [...withTokens, ...untouched]);

      expect(await count(tx, previewSql)).toBe(withTokens.length);
      expect(await tx.$executeRawUnsafe(updateSql)).toBe(withTokens.length);
      expect(await count(tx, checkSql)).toBe(0);

      const after = await bodiesById(tx, ids);
      [...withTokens, ...untouched].forEach((original, i) => expect(after.get(ids[i])).toBe(redactTokens(original)));
      const stored = [...after.values()].join("\n");
      for (const token of t) expect(stored).not.toContain(token);
      untouched.forEach((original, i) => expect(after.get(ids[withTokens.length + i])).toBe(original));

      expect(await count(tx, previewSql)).toBe(0);
      expect(await tx.$executeRawUnsafe(updateSql)).toBe(0);
      expect(await bodiesById(tx, ids)).toEqual(after);

      const inRealTable = await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM public."EmailLog" WHERE id = ANY(${ids})`;
      expect(Number(inRealTable[0].n)).toBe(0);
    });
  });

  it("leaves no sample rows behind", async () => {
    expect(await testDb.emailLog.count({ where: { orgId: "org-scrub-test" } })).toBe(0);
  });
});
