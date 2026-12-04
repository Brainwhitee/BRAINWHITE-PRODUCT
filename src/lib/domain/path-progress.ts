import type { Prisma, PrismaClient } from "@prisma/client";

type Client = PrismaClient | Prisma.TransactionClient;

// Rounded share of `part` in `total` as a 0-100 integer, or null when there is nothing to measure.
export function sharePct(part: number, total: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return null;
  const clamped = Math.min(Math.max(part, 0), total);
  return Math.round((clamped / total) * 100);
}

// Rounded mean of 0-100 percentages, or null for an empty list.
export function averagePct(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

// Completed assignment count per path for one org, in a single grouped query.
export async function completedAssignmentsByPath(client: Client, orgId: string): Promise<Map<string, number>> {
  const groups = await client.assignment.groupBy({
    by: ["pathId"],
    where: { orgId, status: "COMPLETED" },
    _count: { _all: true },
  });
  return new Map(groups.map((g) => [g.pathId, g._count._all]));
}
