import { describe, it, expect } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { archiveMission, createMission, listVersions, publishMission, reviseMission, updateMissionDraft, type MissionActor } from "@/lib/domain/missions";

let n = 0;
async function seedOrg(tx: TestTransactionClient, tag: string, sha: string | null = "sha-one-1111111") {
  const k = `${tag}-${Date.now()}-${n++}`;
  const org = await tx.organisation.create({ data: { name: `Org ${k}`, slug: `ml-${k}` } });
  const mk = (role: string) => tx.user.create({ data: { orgId: org.id, name: role, email: `${k}-${role}@example.com`, role } });
  const [manager, mentor, candidate] = [await mk("MANAGER"), await mk("MENTOR"), await mk("CANDIDATE")];
  const project = await tx.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await tx.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "local", location: "x", lastSyncedSha: sha } });
  const actor = (u: { id: string; role: string }): MissionActor => ({ id: u.id, orgId: org.id, role: u.role });
  return { org, repo, manager: actor(manager), mentor: actor(mentor), candidate: actor(candidate) };
}
type Seed = Awaited<ReturnType<typeof seedOrg>>;

const body = (s: Seed, over: Record<string, unknown> = {}) => ({
  title: "Fix the retry bug", repoId: s.repo.id, mentorId: s.mentor.id, taskTitle: "Retry failed webhooks", taskDescription: "Gives up after one failure.",
  taskAcceptance: ["Retries three times"], criteria: [{ text: "Explains the call flow", required: true }, { text: "Mentions rollout", required: false }], ...over,
});
async function draft(tx: TestTransactionClient, s: Seed, over: Record<string, unknown> = {}) {
  const r = await createMission(tx, s.manager, body(s, over));
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

describe("publishMission", () => {
  it("publishes a complete draft, pins the analysed commit and records who and when; persists", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "p");
      const d = await draft(tx, s);
      const r = await publishMission(tx, s.manager, d.id);
      expect(r.ok && r.value).toMatchObject({ status: "PUBLISHED", version: 1, sourceSha: "sha-one-1111111", publishedById: s.manager.id });
      const row = await tx.mission.findUniqueOrThrow({ where: { id: d.id } });
      expect(row.publishedAt).toBeInstanceOf(Date);
      expect(row.status).toBe("PUBLISHED");
      // a later re-analysis of the repository must not move the pin
      await tx.repository.update({ where: { id: s.repo.id }, data: { lastSyncedSha: "sha-two-2222222" } });
      expect((await tx.mission.findUniqueOrThrow({ where: { id: d.id } })).sourceSha).toBe("sha-one-1111111");
    });
  });

  it("refuses an incomplete draft and lists what is missing; nothing changes", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "i", null);
      const d = await draft(tx, s, { criteria: [{ text: "Only optional", required: false }], taskDescription: "" });
      const r = await publishMission(tx, s.manager, d.id);
      expect(r).toMatchObject({ ok: false, error: "invalid" });
      const msg = r.ok ? "" : r.message;
      expect(msg).toContain("not been analysed");
      expect(msg).toContain("required rubric criterion");
      expect(msg).toContain("task description");
      await tx.user.update({ where: { id: s.mentor.id }, data: { status: "DEACTIVATED" } });
      const r2 = await publishMission(tx, s.manager, d.id);
      expect(r2.ok ? "" : r2.message).toContain("mentor");
      const row = await tx.mission.findUniqueOrThrow({ where: { id: d.id } });
      expect(row).toMatchObject({ status: "DRAFT", sourceSha: null, publishedAt: null });
    });
  });

  it("does not publish a draft that was edited after it was validated (concurrent edit)", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "race");
      const d = await draft(tx, s);
      await tx.mission.update({ where: { id: d.id }, data: { updatedAt: new Date(Date.now() - 60_000) } }); // distinguishable from the edit below
      // The edit lands right after the repository check of the publish validation, i.e. between validation and the status flip.
      let edited = false;
      const racing = new Proxy(tx, {
        get(target, prop, receiver) {
          if (prop !== "repository") return Reflect.get(target, prop, receiver);
          return {
            findFirst: async (args: Parameters<typeof tx.repository.findFirst>[0]) => {
              const row = await tx.repository.findFirst(args);
              if (!edited) {
                edited = true;
                await tx.mission.update({ where: { id: d.id }, data: { taskDescription: "" } }); // now invalid: empty description
              }
              return row;
            },
          };
        },
      }) as typeof tx;
      const r = await publishMission(racing, s.manager, d.id);
      expect(edited).toBe(true);
      expect(r).toMatchObject({ ok: false, error: "conflict" });
      expect(await tx.mission.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ status: "DRAFT", sourceSha: null, publishedAt: null, taskDescription: "" });
      expect(await tx.auditLog.count({ where: { orgId: s.org.id, action: "mission.published" } })).toBe(0);
      // publishing again re-validates the edited draft and refuses it
      expect(await publishMission(tx, s.manager, d.id)).toMatchObject({ ok: false, error: "invalid" });
    });
  });

  it("writes the audit entry in the same transaction as the status change", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "aud");
      const d = await draft(tx, s);
      await publishMission(tx, s.manager, d.id);
      const a = await archiveMission(tx, s.manager, d.id);
      expect(a.ok).toBe(true);
      const rows = await tx.auditLog.findMany({ where: { orgId: s.org.id }, orderBy: { createdAt: "asc" } });
      expect(rows.map((x) => [x.action, x.actorId, x.target])).toEqual([
        ["mission.published", s.manager.id, `${d.id}:v1:sha-one-1111111`],
        ["mission.archived", s.manager.id, `${d.id}:v1`],
      ]);
    });
  });

  it("denies mentor and candidate, hides other orgs, and publishes a draft only once", async () => {
    await runInTransaction(async (tx) => {
      const a = await seedOrg(tx, "a");
      const b = await seedOrg(tx, "b");
      const d = await draft(tx, a);
      for (const who of [a.mentor, a.candidate]) {
        expect(await publishMission(tx, who, d.id)).toMatchObject({ ok: false, error: "forbidden" });
        expect(await archiveMission(tx, who, d.id)).toMatchObject({ ok: false, error: "forbidden" });
        expect(await reviseMission(tx, who, d.id)).toMatchObject({ ok: false, error: "forbidden" });
      }
      expect(await publishMission(tx, b.manager, d.id)).toMatchObject({ ok: false, error: "not_found" });
      expect(await archiveMission(tx, b.manager, d.id)).toMatchObject({ ok: false, error: "not_found" });
      expect(await reviseMission(tx, b.manager, d.id)).toMatchObject({ ok: false, error: "not_found" });
      expect((await tx.mission.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("DRAFT");
      expect((await publishMission(tx, a.manager, d.id)).ok).toBe(true);
      expect(await publishMission(tx, a.manager, d.id)).toMatchObject({ ok: false, error: "conflict" });
    });
  });
});

describe("reviseMission and versioning", () => {
  it("creates the next draft without touching the published version, and publishing it archives the old one", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "r");
      const v1 = await draft(tx, s);
      await publishMission(tx, s.manager, v1.id);
      const snapshot = await tx.mission.findUniqueOrThrow({ where: { id: v1.id }, include: { criteria: { orderBy: { order: "asc" } } } });

      const r = await reviseMission(tx, s.manager, v1.id);
      if (!r.ok) throw new Error(r.message);
      const v2 = r.value;
      expect(v2).toMatchObject({ version: 2, status: "DRAFT", lineageId: v1.lineageId, sourceSha: null, title: v1.title });
      expect(v2.criteria.map((c) => [c.text, c.required])).toEqual([["Explains the call flow", true], ["Mentions rollout", false]]);
      expect(await reviseMission(tx, s.manager, v1.id)).toMatchObject({ ok: false, error: "conflict" }); // a draft already exists
      expect(await reviseMission(tx, s.manager, v2.id)).toMatchObject({ ok: false, error: "conflict" }); // only PUBLISHED can be revised

      // editing the new draft and the published row staying frozen
      await updateMissionDraft(tx, s.manager, v2.id, body(s, { title: "Retry bug, second take", criteria: [{ text: "New rubric item", required: true }] }));
      expect(await updateMissionDraft(tx, s.manager, v1.id, body(s, { title: "Sneaky" }))).toMatchObject({ ok: false, error: "conflict" });
      expect(await tx.mission.findUniqueOrThrow({ where: { id: v1.id }, include: { criteria: { orderBy: { order: "asc" } } } })).toEqual(snapshot);

      await tx.repository.update({ where: { id: s.repo.id }, data: { lastSyncedSha: "sha-two-2222222" } });
      expect((await publishMission(tx, s.manager, v2.id)).ok).toBe(true);
      const rows = await tx.mission.findMany({ where: { lineageId: v1.lineageId }, orderBy: { version: "asc" } });
      expect(rows.map((m) => [m.version, m.status, m.sourceSha])).toEqual([[1, "ARCHIVED", "sha-one-1111111"], [2, "PUBLISHED", "sha-two-2222222"]]);
      expect((await listVersions(tx, s.mentor, v1.lineageId)).map((v) => v.version)).toEqual([2, 1]);
      expect(await listVersions(tx, s.candidate, v1.lineageId)).toEqual([]);
    });
  });
});

describe("archiveMission", () => {
  it("archives a draft or published version once, keeps its content, and an archived row cannot be edited or published", async () => {
    await runInTransaction(async (tx) => {
      const s = await seedOrg(tx, "z");
      const d = await draft(tx, s);
      expect((await archiveMission(tx, s.manager, d.id)).ok).toBe(true);
      expect(await archiveMission(tx, s.manager, d.id)).toMatchObject({ ok: false, error: "conflict" });
      expect(await publishMission(tx, s.manager, d.id)).toMatchObject({ ok: false, error: "conflict" });
      expect(await updateMissionDraft(tx, s.manager, d.id, body(s))).toMatchObject({ ok: false, error: "conflict" });
      const p = await draft(tx, s);
      await publishMission(tx, s.manager, p.id);
      const a = await archiveMission(tx, s.manager, p.id);
      expect(a.ok && a.value).toMatchObject({ status: "ARCHIVED", sourceSha: "sha-one-1111111" });
      expect(await reviseMission(tx, s.manager, p.id)).toMatchObject({ ok: false, error: "conflict" });
    });
  });
});

describe("concurrency on committed data", () => {
  it("rolls the publish back when the audit write fails (no published mission without audit)", async () => {
    const c = await committedPublished();
    try {
      const failingAudit = new Proxy(testDb, {
        get(target, prop, receiver) {
          if (prop !== "$transaction") return Reflect.get(target, prop, receiver);
          return (fn: (tx: TestTransactionClient) => Promise<unknown>) =>
            target.$transaction((tx) =>
              fn(new Proxy(tx, { get: (x, q, r) => (q === "auditLog" ? { create: () => Promise.reject(new Error("audit store down")) } : Reflect.get(x, q, r)) })),
            );
        },
      }) as typeof testDb;
      await expect(publishMission(failingAudit, c.me, c.id)).rejects.toThrow("audit store down");
      expect(await testDb.mission.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: "DRAFT", sourceSha: null, publishedAt: null });
      expect((await publishMission(testDb, c.me, c.id)).ok).toBe(true);
      expect(await testDb.auditLog.count({ where: { orgId: c.org.id, action: "mission.published", target: c.id + ":v1:sha-c" } })).toBe(1);
    } finally {
      await testDb.organisation.delete({ where: { id: c.org.id } });
    }
  });

  async function committedPublished() {
    const k = `conc-${Date.now()}-${n++}`;
    const org = await testDb.organisation.create({ data: { name: k, slug: k } });
    const mgr = await testDb.user.create({ data: { orgId: org.id, name: "m", email: `${k}-m@example.com`, role: "MANAGER" } });
    const mentor = await testDb.user.create({ data: { orgId: org.id, name: "t", email: `${k}-t@example.com`, role: "MENTOR" } });
    const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
    const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "r", source: "local", location: "x", lastSyncedSha: "sha-c" } });
    const me = { id: mgr.id, orgId: org.id, role: "MANAGER" };
    const c = await createMission(testDb, me, { title: "Concurrent", repoId: repo.id, mentorId: mentor.id, taskTitle: "Task", taskDescription: "d", criteria: [{ text: "Required one", required: true }] });
    if (!c.ok) throw new Error(c.message);
    return { org, me, id: c.value.id, lineageId: c.value.lineageId };
  }

  it("two simultaneous publishes of one draft: exactly one wins", async () => {
    const c = await committedPublished();
    try {
      const rs = await Promise.all([publishMission(testDb, c.me, c.id), publishMission(testDb, c.me, c.id)]);
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      expect(await testDb.mission.count({ where: { lineageId: c.lineageId, status: "PUBLISHED" } })).toBe(1);
    } finally {
      await testDb.organisation.delete({ where: { id: c.org.id } });
    }
  });

  it("two simultaneous new versions: exactly one draft v2 exists afterwards", async () => {
    const c = await committedPublished();
    try {
      await publishMission(testDb, c.me, c.id);
      const rs = await Promise.all([reviseMission(testDb, c.me, c.id), reviseMission(testDb, c.me, c.id)]);
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      expect(rs.find((r) => !r.ok)).toMatchObject({ error: "conflict" });
      expect((await testDb.mission.findMany({ where: { lineageId: c.lineageId }, select: { version: true }, orderBy: { version: "asc" } })).map((m) => m.version)).toEqual([1, 2]);
    } finally {
      await testDb.organisation.delete({ where: { id: c.org.id } });
    }
  });
});
