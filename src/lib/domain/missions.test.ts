import { describe, it, expect } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { createMission, getMission, listMissions, parseAcceptance, updateMissionDraft, type MissionActor } from "@/lib/domain/missions";

let n = 0;
async function seedOrg(tx: TestTransactionClient, tag: string) {
  const k = `${tag}-${Date.now()}-${n++}`;
  const org = await tx.organisation.create({ data: { name: `Org ${k}`, slug: `ms-${k}` } });
  const mk = (role: string) => tx.user.create({ data: { orgId: org.id, name: role, email: `${k}-${role}@example.com`, role } });
  const [owner, manager, mentor, candidate] = [await mk("OWNER"), await mk("MANAGER"), await mk("MENTOR"), await mk("CANDIDATE")];
  const project = await tx.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await tx.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "local", location: "x", lastSyncedSha: "abc123" } });
  const path = await tx.learningPath.create({ data: { orgId: org.id, createdBy: manager.id, title: "T" } });
  const actor = (u: { id: string; role: string }): MissionActor => ({ id: u.id, orgId: org.id, role: u.role });
  return { org, owner: actor(owner), manager: actor(manager), mentor: actor(mentor), candidate: actor(candidate), mentorId: mentor.id, repo, path };
}

const valid = (s: Awaited<ReturnType<typeof seedOrg>>, over: Record<string, unknown> = {}) => ({
  title: "Fix the retry bug",
  repoId: s.repo.id,
  mentorId: s.mentorId,
  taskTitle: "Retry failed webhooks",
  taskDescription: "Webhook delivery gives up after one failure.",
  taskAcceptance: ["Retries three times", "Has a test"],
  criteria: [{ text: "Explains the call flow", required: true }, { text: "Mentions rollout", required: false }],
  ...over,
});

describe("missions domain", () => {
  it("creates a draft v1 and reads it back with ordered criteria", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "a");
      const r = await createMission(tx, s.manager, valid(s, { pathId: s.path.id }));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value).toMatchObject({ status: "DRAFT", version: 1, orgId: s.org.id, ownerId: s.manager.id, sourceSha: null, repoId: s.repo.id, pathId: s.path.id });
      expect(r.value.lineageId).toBeTruthy();
      const got = await getMission(tx, s.mentor, r.value.id);
      expect(got.ok && got.value.criteria.map((c) => [c.text, c.required, c.order, c.orgId])).toEqual([
        ["Explains the call flow", true, 0, s.org.id],
        ["Mentions rollout", false, 1, s.org.id],
      ]);
      expect(got.ok && parseAcceptance(got.value.taskAcceptance)).toEqual(["Retries three times", "Has a test"]);
    });
  });

  it("persists across separate clients (committed data is readable, not just in-memory)", async () => {
    const k = `persist-${Date.now()}`;
    const org = await testDb.organisation.create({ data: { name: k, slug: k } });
    try {
      const mgr = await testDb.user.create({ data: { orgId: org.id, name: "m", email: `${k}-m@example.com`, role: "MANAGER" } });
      const mentor = await testDb.user.create({ data: { orgId: org.id, name: "t", email: `${k}-t@example.com`, role: "MENTOR" } });
      const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
      const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "r", source: "local", location: "x" } });
      const me = { id: mgr.id, orgId: org.id, role: "MANAGER" };
      const c = await createMission(testDb, me, { title: "Persisted", repoId: repo.id, mentorId: mentor.id, taskTitle: "A task", criteria: [{ text: "Criterion one", required: true }] });
      expect(c.ok).toBe(true);
      const row = await testDb.mission.findFirst({ where: { orgId: org.id }, include: { criteria: true } });
      expect(row?.title).toBe("Persisted");
      expect(row?.criteria).toHaveLength(1);
    } finally {
      await testDb.organisation.delete({ where: { id: org.id } }); // cascades missions and criteria
    }
  });

  it("rejects invalid input with a message and writes nothing", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "v");
      for (const bad of [valid(s, { title: "x" }), valid(s, { taskTitle: "" }), valid(s, { criteria: [{ text: "ab", required: true }] }), valid(s, { taskAcceptance: Array(21).fill("x") }), { ...valid(s), repoId: undefined }, "nope"]) {
        const r = await createMission(tx, s.manager, bad);
        expect(r).toMatchObject({ ok: false, error: "invalid" });
      }
      expect(await tx.mission.count({ where: { orgId: s.org.id } })).toBe(0);
    });
  });

  it("denies roles without missions:manage (mentor, candidate) and allows owner", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "r");
      expect(await createMission(tx, s.mentor, valid(s))).toMatchObject({ ok: false, error: "forbidden" });
      expect(await createMission(tx, s.candidate, valid(s))).toMatchObject({ ok: false, error: "forbidden" });
      expect((await createMission(tx, s.owner, valid(s))).ok).toBe(true);
      expect(await tx.mission.count({ where: { orgId: s.org.id } })).toBe(1);
      const m = await tx.mission.findFirstOrThrow({ where: { orgId: s.org.id } });
      expect(await updateMissionDraft(tx, s.mentor, m.id, valid(s))).toMatchObject({ ok: false, error: "forbidden" });
      expect(await getMission(tx, s.candidate, m.id)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await listMissions(tx, s.candidate)).toMatchObject({ ok: false, error: "forbidden" });
      expect((await getMission(tx, s.mentor, m.id)).ok).toBe(true);
    });
  });

  it("denies cross-org references and cross-org reads/writes", async () => {
    await runInTransaction(async (tx) => {
      const a = await seedOrg(tx, "x1");
      const b = await seedOrg(tx, "x2");
      expect(await createMission(tx, a.manager, valid(a, { repoId: b.repo.id }))).toMatchObject({ ok: false, error: "invalid" });
      expect(await createMission(tx, a.manager, valid(a, { mentorId: b.mentorId }))).toMatchObject({ ok: false, error: "invalid" });
      expect(await createMission(tx, a.manager, valid(a, { pathId: b.path.id }))).toMatchObject({ ok: false, error: "invalid" });
      const m = await createMission(tx, a.manager, valid(a));
      if (!m.ok) throw new Error("setup");
      expect(await getMission(tx, b.manager, m.value.id)).toMatchObject({ ok: false, error: "not_found" });
      expect(await updateMissionDraft(tx, b.manager, m.value.id, valid(b))).toMatchObject({ ok: false, error: "not_found" });
      const list = await listMissions(tx, b.manager);
      expect(list.ok && list.value.items).toHaveLength(0);
      const after = await tx.mission.findUniqueOrThrow({ where: { id: m.value.id } });
      expect(after.title).toBe("Fix the retry bug");
    });
  });

  it("rejects a deactivated or non-mentor-role user as mentor", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "m");
      await tx.user.update({ where: { id: s.mentorId }, data: { status: "DEACTIVATED" } });
      expect(await createMission(tx, s.manager, valid(s))).toMatchObject({ ok: false, error: "invalid" });
      expect(await createMission(tx, s.manager, valid(s, { mentorId: s.candidate.id }))).toMatchObject({ ok: false, error: "invalid" });
    });
  });

  it("updates a draft (replaces criteria) and refuses to edit PUBLISHED or ARCHIVED rows", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "u");
      const c = await createMission(tx, s.manager, valid(s));
      if (!c.ok) throw new Error("setup");
      const u = await updateMissionDraft(tx, s.manager, c.value.id, valid(s, { title: "Renamed mission", criteria: [{ text: "Only one", required: true }] }));
      expect(u.ok && u.value.title).toBe("Renamed mission");
      expect(await tx.missionCriterion.count({ where: { missionId: c.value.id } })).toBe(1);
      expect(await updateMissionDraft(tx, s.manager, c.value.id, valid(s, { title: "x" }))).toMatchObject({ ok: false, error: "invalid" });
      for (const status of ["PUBLISHED", "ARCHIVED"]) {
        await tx.mission.update({ where: { id: c.value.id }, data: { status } });
        expect(await updateMissionDraft(tx, s.manager, c.value.id, valid(s, { title: "Changed again" }))).toMatchObject({ ok: false, error: "conflict" });
      }
      expect((await tx.mission.findUniqueOrThrow({ where: { id: c.value.id } })).title).toBe("Renamed mission");
    });
  });

  it("lists with status filter and cursor pagination, org-scoped", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "l");
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const r = await createMission(tx, s.manager, valid(s, { title: `Mission ${i}` }));
        if (r.ok) ids.push(r.value.id);
      }
      await tx.mission.update({ where: { id: ids[0] }, data: { status: "ARCHIVED" } });
      const p1 = await listMissions(tx, s.manager, { take: 2 });
      expect(p1.ok && p1.value.items).toHaveLength(2);
      const p2 = await listMissions(tx, s.manager, { take: 2, cursor: p1.ok ? (p1.value.nextCursor ?? undefined) : undefined });
      expect(p2.ok && p2.value.items).toHaveLength(1);
      expect(p2.ok && p2.value.nextCursor).toBeNull();
      const drafts = await listMissions(tx, s.mentor, { status: "DRAFT" });
      expect(drafts.ok && drafts.value.items.map((m) => m.id).sort()).toEqual([ids[1], ids[2]].sort());
    });
  });

  it("enforces one row per (lineage, version) in the database", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "q");
      const c = await createMission(tx, s.manager, valid(s));
      if (!c.ok) throw new Error("setup");
      await expect(
        tx.mission.create({ data: { orgId: s.org.id, lineageId: c.value.lineageId, version: 1, repoId: s.repo.id, ownerId: s.manager.id, mentorId: s.mentorId, title: "dup", taskTitle: "dup" } }),
      ).rejects.toThrow();
    });
  });
});
