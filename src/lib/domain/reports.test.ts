import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { seedReportOrg } from "../../../tests/report-fixtures";
import { serialiseWithScheduler } from "../../../tests/scheduler-lock";

// LLM boundary only: a slow, grounded rewrite widens the race window between two overlapping ticks.
const ai = vi.hoisted(() => ({
  isAiConfigured: vi.fn(() => true),
  callAi: vi.fn(async () => {
    await new Promise((r) => setTimeout(r, 150));
    return { text: "Rewritten narrative." };
  }),
}));
vi.mock("@/lib/ai", () => ai);

import { db } from "@/lib/db";
import { generateReport, JOBS_PAGE_SIZE, runJobs } from "@/lib/domain/reports";

const orgIds: string[] = [];
let savedResend: string | undefined;

// Counts this file's own alerts and reports, so a concurrent global scheduler run from another file would break it.
serialiseWithScheduler();

beforeEach(() => {
  savedResend = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY; // email stays on the logged path; no network
  vi.spyOn(console, "log").mockImplementation(() => {});
  ai.callAi.mockClear();
});
afterEach(async () => {
  if (savedResend !== undefined) process.env.RESEND_API_KEY = savedResend;
  vi.restoreAllMocks();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("runJobs weekly reports under overlapping ticks", () => {
  it("creates one report, calls the LLM once and emails each recipient once", async () => {
    const { org, assignment, manager, mentor } = await seedReportOrg("weekly", orgIds, { startDaysAgo: 8 });
    const [r1, r2] = await Promise.all([runJobs(org.id), runJobs(org.id)]);
    expect(r1.weekly + r2.weekly).toBe(1);

    const reports = await testDb.report.findMany({ where: { assignmentId: assignment.id } });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ type: "WEEKLY", periodKey: assignment.startDate.toISOString(), narrative: "Rewritten narrative." });
    expect(reports[0].sentAt).not.toBeNull();
    expect(ai.callAi).toHaveBeenCalledTimes(1);
    expect(await testDb.emailLog.count({ where: { orgId: org.id, to: mentor.email } })).toBe(1);
    expect(await testDb.emailLog.count({ where: { orgId: org.id, to: manager.email } })).toBe(1);

    await runJobs(org.id); // a later tick inside the same week does nothing
    expect(await testDb.report.count({ where: { assignmentId: assignment.id } })).toBe(1);
  });

  it("creates one final report for a completed assignment under overlapping ticks", async () => {
    const { org, assignment } = await seedReportOrg("final", orgIds, { startDaysAgo: 1 });
    await testDb.assignment.update({ where: { id: assignment.id }, data: { status: "COMPLETED" } });
    const [r1, r2] = await Promise.all([runJobs(org.id), runJobs(org.id)]);
    expect(r1.final + r2.final).toBe(1);
    expect(await testDb.report.count({ where: { assignmentId: assignment.id, type: "FINAL", periodKey: "final" } })).toBe(1);
  });

  it("keeps manual and legacy (null key) reports unconstrained", async () => {
    const { assignment } = await seedReportOrg("manual", orgIds, { startDaysAgo: 2 });
    const a = await generateReport(assignment.id, "WEEKLY");
    const b = await generateReport(assignment.id, "WEEKLY");
    expect(a.id).not.toBe(b.id);
    expect([a.periodKey, b.periodKey]).toEqual([null, null]);
  });
});

describe("runJobs overdue alerts", () => {
  it("notifies the mentor once when two ticks overlap", async () => {
    const { org, mentor } = await seedReportOrg("overdue", orgIds, { overdueTasks: 1 });
    const [r1, r2] = await Promise.all([runJobs(org.id), runJobs(org.id)]);
    expect(r1.overdue + r2.overdue).toBe(1);
    expect(await testDb.notification.count({ where: { userId: mentor.id, title: "Task overdue" } })).toBe(1);
  });

  it("processes every row across pages and loads users once per page", async () => {
    const { org, mentor, assignment } = await seedReportOrg("pages", orgIds, { overdueTasks: 7 });
    const findMany = vi.spyOn(db.user, "findMany");
    const findUnique = vi.spyOn(db.user, "findUnique");
    const out = await runJobs(org.id, { pageSize: 3 });
    expect(out.overdue).toBe(7);
    expect(findMany).toHaveBeenCalledTimes(3); // pages of 3, 3, 1
    expect(findUnique).not.toHaveBeenCalled();
    expect(await testDb.taskAssignment.count({ where: { assignmentId: assignment.id, overdueAlerted: false } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: mentor.id, title: "Task overdue" } })).toBe(7);
  });

  it("never alerts a mentor from another organisation or a deactivated mentor", async () => {
    const { org, manager, assignment } = await seedReportOrg("scope", orgIds, { overdueTasks: 1 });
    const other = await seedReportOrg("scope-other", orgIds);
    await testDb.assignment.update({ where: { id: assignment.id }, data: { mentorId: other.mentor.id } });
    expect((await runJobs(org.id)).overdue).toBe(1);
    expect(await testDb.notification.count({ where: { userId: other.mentor.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: manager.id, title: "Task overdue" } })).toBe(1);

    const again = await seedReportOrg("inactive", orgIds, { overdueTasks: 1 });
    await testDb.user.update({ where: { id: again.mentor.id }, data: { status: "DEACTIVATED" } });
    expect((await runJobs(again.org.id)).overdue).toBe(1);
    expect(await testDb.notification.count({ where: { userId: again.mentor.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: again.manager.id, title: "Task overdue" } })).toBe(1);
  });

  it("releases the overdue claim when the alert fails so a later tick retries", async () => {
    const { org, mentor, assignment } = await seedReportOrg("overdue-retry", orgIds, { overdueTasks: 1 });
    const spy = vi.spyOn(db.notification, "create").mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const first = await runJobs(org.id);
    expect(first).toMatchObject({ overdue: 0, failed: 1 });
    expect(await testDb.taskAssignment.count({ where: { assignmentId: assignment.id, overdueAlerted: false } })).toBe(1);

    spy.mockRestore();
    expect((await runJobs(org.id)).overdue).toBe(1);
    expect(await testDb.notification.count({ where: { userId: mentor.id, title: "Task overdue" } })).toBe(1);
  });

  it("handles more rows than the default page size", async () => {
    const { org, assignment } = await seedReportOrg("bigpage", orgIds, { overdueTasks: JOBS_PAGE_SIZE + 5 });
    expect((await runJobs(org.id)).overdue).toBe(JOBS_PAGE_SIZE + 5);
    expect(await testDb.taskAssignment.count({ where: { assignmentId: assignment.id, overdueAlerted: true } })).toBe(JOBS_PAGE_SIZE + 5);
  }, 60_000);
});
