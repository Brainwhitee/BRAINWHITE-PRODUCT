import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { seedReportOrg } from "../../../tests/report-fixtures";
import { serialiseWithScheduler } from "../../../tests/scheduler-lock";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai", () => ({ isAiConfigured: () => false, callAi: vi.fn() }));

import { runJobsNow } from "./actions";

const orgIds: string[] = [];
let savedResend: string | undefined;

// Asserts another org is untouched, so a concurrent global scheduler run from another file would break it.
serialiseWithScheduler();

async function loginAs(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}

beforeEach(() => {
  sessionToken = undefined;
  savedResend = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  if (savedResend !== undefined) process.env.RESEND_API_KEY = savedResend;
  vi.restoreAllMocks();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

const untouched = async (assignmentId: string) => ({
  reports: await testDb.report.count({ where: { assignmentId } }),
  alerted: await testDb.taskAssignment.count({ where: { assignmentId, overdueAlerted: true } }),
});

describe("runJobsNow", () => {
  it("runs jobs for the caller's org only and audits the run", async () => {
    const a = await seedReportOrg("act-a", orgIds, { startDaysAgo: 8, overdueTasks: 2 });
    const b = await seedReportOrg("act-b", orgIds, { startDaysAgo: 8, overdueTasks: 2 });
    await loginAs(a.manager.id);
    await runJobsNow();

    expect(await untouched(a.assignment.id)).toEqual({ reports: 1, alerted: 2 });
    expect(await untouched(b.assignment.id)).toEqual({ reports: 0, alerted: 0 });
    expect(await testDb.emailLog.count({ where: { orgId: b.org.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: { in: [b.manager.id, b.mentor.id] } } })).toBe(0);
    const log = await testDb.auditLog.findFirstOrThrow({ where: { orgId: a.org.id, action: "jobs.run" } });
    expect(JSON.parse(log.target ?? "{}")).toMatchObject({ overdue: 2, weekly: 1 });
  });

  it("redirects unauthenticated callers to login without running anything", async () => {
    const a = await seedReportOrg("act-anon", orgIds, { startDaysAgo: 8, overdueTasks: 1 });
    await expect(runJobsNow()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await untouched(a.assignment.id)).toEqual({ reports: 0, alerted: 0 });
  });

  it.each(["mentor", "cand"] as const)("forbids the %s role", async (who) => {
    const a = await seedReportOrg(`act-${who}`, orgIds, { startDaysAgo: 8, overdueTasks: 1 });
    await loginAs(a[who].id);
    await expect(runJobsNow()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await untouched(a.assignment.id)).toEqual({ reports: 0, alerted: 0 });
  });
});
