import { describe, it, expect, vi, afterEach } from "vitest";
import { runInTransaction, type TestTransactionClient } from "tests/setup";
import { graphAccess } from "@/lib/domain/graph-access";

async function seed(tx: TestTransactionClient, tag: string) {
  const org = await tx.organisation.create({ data: { name: `Org ${tag}`, slug: `ga-${tag}-${Date.now()}` } });
  // Each user gets a unique label (separate from role) so emails never collide, even for the
  // two CANDIDATE users or when inserts land in the same millisecond.
  const mk = (label: string, role: string) =>
    tx.user.create({ data: { orgId: org.id, name: label, email: `${tag}-${label}-${Date.now()}@example.com`, role } });
  const [manager, candidate, idle] = [await mk("manager", "MANAGER"), await mk("candidate", "CANDIDATE"), await mk("idle", "CANDIDATE")];
  const project = await tx.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await tx.repository.create({ data: { orgId: org.id, projectId: project.id, name: "r", source: "local", location: "x" } });
  const path = await tx.learningPath.create({ data: { orgId: org.id, createdBy: manager.id, title: "T", type: "NEW_PROJECT" } });
  await tx.assignment.create({ data: { orgId: org.id, userId: candidate.id, pathId: path.id, pathVersion: 1, startDate: new Date() } });
  return { org, manager, candidate, idle, repo };
}

describe("graphAccess seed helper", () => {
  afterEach(() => vi.restoreAllMocks());

  // Regression: two users with the same role used to get an identical email whenever
  // both inserts landed in the same millisecond (fast CI runners), failing the unique
  // constraint on `email`. Freezing the clock forces that collision deterministically.
  it("creates unique emails even when every insert happens in the same millisecond", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "frozen");
      const emails = await tx.user.findMany({ where: { orgId: s.org.id }, select: { email: true } });
      expect(emails).toHaveLength(3);
      expect(new Set(emails.map((u) => u.email)).size).toBe(3);
    });
  });
});

describe("graphAccess", () => {
  it("lets staff and an assigned candidate read; refuses an unassigned candidate; hides other orgs", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "a");
      const b = await seed(tx, "b");
      expect(await graphAccess(tx, a.manager, a.repo.id)).toBe("ok");
      expect(await graphAccess(tx, a.candidate, a.repo.id)).toBe("ok");
      expect(await graphAccess(tx, a.idle, a.repo.id)).toBe("forbidden");
      expect(await graphAccess(tx, b.manager, a.repo.id)).toBe("not_found"); // cross-org: indistinguishable from missing
      expect(await graphAccess(tx, a.manager, "nope")).toBe("not_found");
    });
  });
});
