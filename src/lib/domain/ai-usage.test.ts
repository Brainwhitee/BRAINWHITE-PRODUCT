import { afterEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { aiUsageSummary, recordAiUsage, type AiUsageRecord } from "./ai-usage";

const orgIds: string[] = [];
const T0 = new Date("2031-03-01T00:00:00.000Z");
const at = (days: number) => new Date(T0.getTime() + days * 86400_000);

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Usage", slug: `usage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } });
  orgIds.push(org.id);
  return org;
}

const row = (orgId: string | null, over: Partial<AiUsageRecord> = {}): AiUsageRecord => ({
  orgId, userId: null, task: "chat", provider: "groq", model: "m", inputTokens: 100, outputTokens: 10, latencyMs: 50, ok: true, ...over,
});

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } }); // usage rows cascade
});

describe("recordAiUsage", () => {
  it("persists counts and timings only", async () => {
    const org = await makeOrg();
    expect(await recordAiUsage(testDb, row(org.id, { task: "report", latencyMs: 12.6 }))).toBe(true);
    const rows = await testDb.aiUsage.findMany({ where: { orgId: org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ task: "report", provider: "groq", inputTokens: 100, outputTokens: 10, latencyMs: 13, ok: true });
  });

  it("returns false and logs a safe warning when the insert fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await recordAiUsage(testDb, row("org-that-does-not-exist"))).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/^\[ai-usage\] could not record usage for task chat: \w+$/);
  });
});

describe("aiUsageSummary", () => {
  it("totals by task for one org inside the window and ignores other orgs", async () => {
    const [mine, other] = [await makeOrg(), await makeOrg()];
    await testDb.aiUsage.createMany({
      data: [
        { ...row(mine.id), createdAt: at(1) },
        { ...row(mine.id, { inputTokens: 50, outputTokens: null, ok: false }), createdAt: at(2) },
        { ...row(mine.id, { task: "summary", inputTokens: 1000, outputTokens: 200, latencyMs: 900 }), createdAt: at(3) },
        { ...row(mine.id, { inputTokens: 9999 }), createdAt: at(10) }, // outside the window
        { ...row(other.id, { inputTokens: 7777 }), createdAt: at(1) }, // other org
      ],
    });

    const summary = await aiUsageSummary(testDb, mine.id, at(0), at(7));
    expect(summary).toEqual([
      { task: "chat", calls: 2, failedCalls: 1, inputTokens: 150, outputTokens: 10, latencyMs: 100 },
      { task: "summary", calls: 1, failedCalls: 0, inputTokens: 1000, outputTokens: 200, latencyMs: 900 },
    ]);
    expect(await aiUsageSummary(testDb, other.id, at(0), at(7))).toEqual([
      { task: "chat", calls: 1, failedCalls: 0, inputTokens: 7777, outputTokens: 10, latencyMs: 50 },
    ]);
  });

  it("returns an empty list when the org has no usage", async () => {
    const org = await makeOrg();
    expect(await aiUsageSummary(testDb, org.id, at(0), at(7))).toEqual([]);
  });
});
