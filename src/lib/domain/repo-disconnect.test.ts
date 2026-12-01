import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { disconnectRepository } from "@/lib/domain/repo-disconnect";

let n = 0;
async function seed(tx: TestTransactionClient, tag: string) {
  const k = `${tag}-${Date.now()}-${n++}`;
  const org = await tx.organisation.create({ data: { name: `Org ${k}`, slug: `rd-${k}` } });
  const manager = await tx.user.create({ data: { orgId: org.id, name: "M", email: `${k}-m@example.com`, role: "MANAGER" } });
  const candidate = await tx.user.create({ data: { orgId: org.id, name: "C", email: `${k}-c@example.com`, role: "CANDIDATE" } });
  const project = await tx.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await tx.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "local", location: "x", lastSyncedSha: "abc123" } });
  const mission = (status: string) =>
    tx.mission.create({ data: { orgId: org.id, lineageId: `l-${k}-${n++}`, status, repoId: repo.id, ownerId: manager.id, mentorId: manager.id, title: "Mission", taskTitle: "Task" } });
  return { org, manager, candidate, repo, mission };
}

describe("disconnectRepository", () => {
  it("deletes a repository without missions", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "a");
      const r = await disconnectRepository(tx, { orgId: s.org.id, role: "MANAGER" }, s.repo.id);
      expect(r).toEqual({ ok: true });
      expect(await tx.repository.count({ where: { id: s.repo.id } })).toBe(0);
    });
  });

  it.each(["DRAFT", "PUBLISHED", "ARCHIVED"])("refuses with a clear error when a %s mission exists and keeps everything", async (status) => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "b");
      const m = await s.mission(status);
      const r = await disconnectRepository(tx, { orgId: s.org.id, role: "OWNER" }, s.repo.id);
      expect(r).toMatchObject({ ok: false, error: "has_missions" });
      if (!r.ok) expect(r.message).toMatch(/has missions/);
      expect(await tx.repository.count({ where: { id: s.repo.id } })).toBe(1);
      expect(await tx.mission.count({ where: { id: m.id } })).toBe(1);
    });
  });

  it("denies a role without codebase:manage", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "c");
      const r = await disconnectRepository(tx, { orgId: s.org.id, role: "CANDIDATE" }, s.repo.id);
      expect(r).toMatchObject({ ok: false, error: "forbidden" });
      expect(await tx.repository.count({ where: { id: s.repo.id } })).toBe(1);
    });
  });

  it("does not touch another organisation's repository", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "d1");
      const b = await seed(tx, "d2");
      const r = await disconnectRepository(tx, { orgId: b.org.id, role: "OWNER" }, a.repo.id);
      expect(r).toMatchObject({ ok: false, error: "not_found" });
      expect(await tx.repository.count({ where: { id: a.repo.id } })).toBe(1);
    });
  });
});

describe("Mission.repoId foreign key", () => {
  it("rejects a direct repository delete at the database and still lets the organisation be deleted", async () => {
    // Committed data on purpose: a failed statement aborts a rolled-back test transaction.
    const k = `fk-${Date.now()}-${n++}`;
    const org = await testDb.organisation.create({ data: { name: `Org ${k}`, slug: `rd-${k}` } });
    try {
      const user = await testDb.user.create({ data: { orgId: org.id, name: "M", email: `${k}@example.com`, role: "MANAGER" } });
      const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
      const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "local", location: "x" } });
      await testDb.mission.create({ data: { orgId: org.id, lineageId: `l-${k}`, status: "PUBLISHED", repoId: repo.id, ownerId: user.id, mentorId: user.id, title: "M", taskTitle: "T" } });
      const err = await testDb.repository.delete({ where: { id: repo.id } }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect((err as Prisma.PrismaClientKnownRequestError).code).toBe("P2003");
      expect(await testDb.mission.count({ where: { repoId: repo.id } })).toBe(1);
    } finally {
      await testDb.organisation.delete({ where: { id: org.id } });
    }
    expect(await testDb.mission.count({ where: { orgId: org.id } })).toBe(0);
  });
});
