import { describe, it, expect } from "vitest";
import { runInTransaction, type TestTransactionClient } from "tests/setup";
import { averagePct, completedAssignmentsByPath, sharePct } from "@/lib/domain/path-progress";

describe("sharePct", () => {
  it("returns the rounded share", () => {
    expect(sharePct(1, 3)).toBe(33);
    expect(sharePct(2, 3)).toBe(67);
    expect(sharePct(4, 4)).toBe(100);
    expect(sharePct(0, 5)).toBe(0);
  });

  it("returns null when there is nothing to measure", () => {
    expect(sharePct(0, 0)).toBeNull();
    expect(sharePct(1, -1)).toBeNull();
    expect(sharePct(Number.NaN, 2)).toBeNull();
  });

  it("clamps out-of-range parts to 0-100", () => {
    expect(sharePct(5, 2)).toBe(100);
    expect(sharePct(-1, 2)).toBe(0);
  });
});

describe("averagePct", () => {
  it("returns the rounded mean", () => {
    expect(averagePct([0, 50, 100])).toBe(50);
    expect(averagePct([33, 34])).toBe(34);
  });

  it("returns null for an empty list", () => {
    expect(averagePct([])).toBeNull();
  });
});

async function seedOrg(tx: TestTransactionClient, tag: string) {
  const stamp = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const org = await tx.organisation.create({ data: { name: `Org ${tag}`, slug: `pp-${stamp}` } });
  const manager = await tx.user.create({ data: { orgId: org.id, name: "M", email: `m-${stamp}@example.com`, role: "MANAGER" } });
  const mkCandidate = (i: number) =>
    tx.user.create({ data: { orgId: org.id, name: `C${i}`, email: `c${i}-${stamp}@example.com`, role: "CANDIDATE" } });
  const mkPath = (title: string) =>
    tx.learningPath.create({ data: { orgId: org.id, createdBy: manager.id, title, type: "NEW_JOINEE" } });
  const assign = (userId: string, pathId: string, status: string) =>
    tx.assignment.create({ data: { orgId: org.id, userId, pathId, pathVersion: 1, startDate: new Date(), status } });
  return { org, mkCandidate, mkPath, assign };
}

describe("completedAssignmentsByPath", () => {
  it("counts completed assignments per path, scoped to the org", async () => {
    await runInTransaction(async (tx) => {
      const a = await seedOrg(tx, "a");
      const b = await seedOrg(tx, "b");
      const [c1, c2, c3] = [await a.mkCandidate(1), await a.mkCandidate(2), await a.mkCandidate(3)];
      const p1 = await a.mkPath("P1");
      const p2 = await a.mkPath("P2");
      const p3 = await a.mkPath("P3");
      await a.assign(c1.id, p1.id, "COMPLETED");
      await a.assign(c2.id, p1.id, "COMPLETED");
      await a.assign(c3.id, p1.id, "ACTIVE");
      await a.assign(c1.id, p2.id, "ACTIVE");

      // Another org's completed assignment must never leak into org A's counts.
      const other = await b.mkCandidate(1);
      const otherPath = await b.mkPath("Other");
      await b.assign(other.id, otherPath.id, "COMPLETED");

      const counts = await completedAssignmentsByPath(tx, a.org.id);
      expect(counts.get(p1.id)).toBe(2);
      expect(counts.has(p2.id)).toBe(false);
      expect(counts.has(p3.id)).toBe(false);
      expect(counts.has(otherPath.id)).toBe(false);
      expect(counts.size).toBe(1);

      const persisted = await tx.assignment.count({ where: { orgId: a.org.id, pathId: p1.id } });
      expect(sharePct(counts.get(p1.id) ?? 0, persisted)).toBe(67);
    });
  });
});
