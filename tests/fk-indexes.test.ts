import { describe, it, expect } from "vitest";
import { testDb } from "./setup";

// Indexes added by prisma/migrations/20261202163210_fk_indexes. Each entry is [table, index name, columns]
// and matches an @@index in prisma/schema.prisma. The test DB is migrated with `test-db.ps1 deploy`,
// so this checks that the migration really created every index with the expected column order.
const EXPECTED: [string, string, string][] = [
  ["Session", "Session_userId_idx", "userId"],
  ["Notification", "Notification_userId_idx", "userId"],
  ["File", "File_moduleId_idx", "moduleId"],
  ["Symbol", "Symbol_fileId_idx", "fileId"],
  ["SyncRun", "SyncRun_repoId_startedAt_idx", "repoId, startedAt"],
  ["PathSection", "PathSection_pathId_idx", "pathId"],
  ["PathItem", "PathItem_sectionId_idx", "sectionId"],
  ["Handout", "Handout_pathId_idx", "pathId"],
  ["Handout", "Handout_itemId_idx", "itemId"],
  ["Assignment", "Assignment_pathId_idx", "pathId"],
  ["Task", "Task_pathId_idx", "pathId"],
  ["TaskAssignment", "TaskAssignment_assignmentId_idx", "assignmentId"],
  ["TaskAssignment", "TaskAssignment_taskId_idx", "taskId"],
  ["TaskAssignment", "TaskAssignment_status_idx", "status"],
  ["PullRequest", "PullRequest_taskAssignmentId_idx", "taskAssignmentId"],
  ["MentorFeedback", "MentorFeedback_assignmentId_idx", "assignmentId"],
];

describe("foreign-key and filter indexes", () => {
  it("exist in the migrated database with the expected columns", async () => {
    const rows = await testDb.$queryRaw<{ tablename: string; indexname: string; indexdef: string }[]>`
      SELECT tablename, indexname, indexdef FROM pg_indexes
      WHERE schemaname = current_schema() AND indexname = ANY(${EXPECTED.map((e) => e[1])})`;
    const byName = new Map(rows.map((r) => [r.indexname, r]));

    for (const [table, name, columns] of EXPECTED) {
      const row = byName.get(name);
      expect(row, `missing index ${name}`).toBeDefined();
      expect(row?.tablename).toBe(table);
      // pg_indexes only quotes identifiers that need it (mixed case), so compare without quotes.
      expect(row?.indexdef.replaceAll('"', "")).toContain(`USING btree (${columns})`);
    }
  });

  it("lets the planner serve the per-file symbol delete from Symbol_fileId_idx", async () => {
    // Seq scans are disabled only inside this transaction so the plan does not depend on table size.
    const plan = await testDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL enable_seqscan = off");
      return tx.$queryRaw<{ "QUERY PLAN": string }[]>`EXPLAIN DELETE FROM "Symbol" WHERE "fileId" = ${"no-such-file"}`;
    });
    expect(plan.map((p) => p["QUERY PLAN"]).join("\n")).toContain("Symbol_fileId_idx");
  });
});
