import type { DbClient } from "../db";

// What a call was for. Wider than the routing task in ai.ts: slides and diagrams route as "summary".
export const AI_USAGE_TASKS = ["chat", "summary", "report", "slides", "diagram", "public_chat"] as const;
export type AiUsageTask = (typeof AI_USAGE_TASKS)[number];

// Counts and timings only. Never add prompt text, answers or anything a user typed.
export type AiUsageRecord = {
  orgId: string | null;
  userId: string | null;
  task: AiUsageTask;
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  ok: boolean;
};

// Best-effort: a failed insert is logged (error class only) and never fails the caller's request.
export async function recordAiUsage(client: DbClient, row: AiUsageRecord): Promise<boolean> {
  try {
    await client.aiUsage.create({ data: { ...row, latencyMs: Math.max(0, Math.round(row.latencyMs)) } });
    return true;
  } catch (err) {
    console.warn(`[ai-usage] could not record usage for task ${row.task}: ${err instanceof Error ? err.name : "unknown"}`);
    return false;
  }
}

export type AiUsageTaskTotals = {
  task: string;
  calls: number;
  failedCalls: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
};

// Totals per task for one org in [from, to). Always scoped by orgId.
export async function aiUsageSummary(client: DbClient, orgId: string, from: Date, to: Date): Promise<AiUsageTaskTotals[]> {
  const where = { orgId, createdAt: { gte: from, lt: to } };
  const [all, failed] = await Promise.all([
    client.aiUsage.groupBy({
      by: ["task"],
      where,
      _count: { _all: true },
      _sum: { inputTokens: true, outputTokens: true, latencyMs: true },
      orderBy: { task: "asc" },
    }),
    client.aiUsage.groupBy({ by: ["task"], where: { ...where, ok: false }, _count: { _all: true }, orderBy: { task: "asc" } }),
  ]);
  const failedByTask = new Map(failed.map((f) => [f.task, f._count._all]));
  return all.map((g) => ({
    task: g.task,
    calls: g._count._all,
    failedCalls: failedByTask.get(g.task) ?? 0,
    inputTokens: g._sum.inputTokens ?? 0,
    outputTokens: g._sum.outputTokens ?? 0,
    latencyMs: g._sum.latencyMs ?? 0,
  }));
}
