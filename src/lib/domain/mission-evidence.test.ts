import { describe, it, expect, afterEach } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { createMission, publishMission, reviseMission, type MissionActor } from "@/lib/domain/missions";
import { decideEvidence, getEvidenceForReview, learnerMissions, parseGithubPrUrl, reviewQueue, submitEvidence } from "@/lib/domain/mission-evidence";

type Db = TestTransactionClient | typeof testDb;
let n = 0;
const committedOrgs: string[] = [];
afterEach(async () => {
  if (committedOrgs.length) await testDb.organisation.deleteMany({ where: { id: { in: committedOrgs.splice(0) } } });
});

async function seed(tx: Db, tag: string) {
  const k = `${tag}-${Date.now()}-${n++}`;
  const org = await tx.organisation.create({ data: { name: `Org ${k}`, slug: `ev-${k}` } });
  const mk = (role: string, name = role) => tx.user.create({ data: { orgId: org.id, name, email: `${k}-${name}@example.com`, role } });
  const [manager, mentor, otherMentor, learner, otherLearner] = [await mk("MANAGER"), await mk("MENTOR"), await mk("MENTOR", "m2"), await mk("CANDIDATE"), await mk("CANDIDATE", "c2")];
  const project = await tx.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await tx.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "github", location: "Acme/api", lastSyncedSha: "sha-1111111" } });
  const path = await tx.learningPath.create({ data: { orgId: org.id, title: "Path", createdBy: manager.id } });
  const assignment = await tx.assignment.create({ data: { orgId: org.id, userId: learner.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId: mentor.id } });
  const actor = (u: { id: string; role: string }): MissionActor => ({ id: u.id, orgId: org.id, role: u.role });
  const m = await createMission(tx, actor(manager), {
    title: "Fix retries", repoId: repo.id, pathId: path.id, mentorId: mentor.id, taskTitle: "Retry webhooks", taskDescription: "Gives up after one failure.",
    criteria: [{ text: "Explains the call flow", required: true }, { text: "Mentions rollout", required: false }],
  });
  if (!m.ok) throw new Error(m.message);
  const pub = await publishMission(tx, actor(manager), m.value.id);
  if (!pub.ok) throw new Error(pub.message);
  return {
    org, assignment, mission: pub.value, criteria: pub.value.criteria,
    manager: actor(manager), mentor: actor(mentor), otherMentor: actor(otherMentor), learner: actor(learner), otherLearner: actor(otherLearner),
  };
}
type Seed = Awaited<ReturnType<typeof seed>>;

const EXPLAIN = "I added a bounded retry loop in the webhook worker because failures were transient; tests cover three failures then success.";
const evidence = (s: Seed, over: Record<string, unknown> = {}) => ({ assignmentId: s.assignment.id, missionId: s.mission.id, prUrl: "https://github.com/acme/api/pull/7/files", explanation: EXPLAIN, ...over });
const marks = (s: Seed, met = true) => s.criteria.map((c) => ({ criterionId: c.id, met }));
async function submitted(tx: Db, s: Seed) {
  const r = await submitEvidence(tx, s.learner, evidence(s));
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

describe("parseGithubPrUrl", () => {
  it("accepts pull request links only", () => {
    expect(parseGithubPrUrl("https://github.com/acme/api/pull/7")).toEqual({ owner: "acme", name: "api", number: 7 });
    for (const bad of ["http://github.com/acme/api/pull/7", "https://github.com/acme/api/issues/7", "https://evil.com/acme/api/pull/7", "https://github.com/acme/api/pull/0", "nonsense"]) {
      expect(parseGithubPrUrl(bad)).toBeNull();
    }
  });
});

describe("submitEvidence", () => {
  it("persists version 1 with a normalised PR link, audits and notifies the mentor", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "ok");
      const ev = await submitted(tx, s);
      const row = await tx.missionEvidence.findUniqueOrThrow({ where: { id: ev.id } });
      expect(row).toMatchObject({ version: 1, orgId: s.org.id, learnerId: s.learner.id, missionId: s.mission.id, lineageId: s.mission.lineageId, prUrl: "https://github.com/acme/api/pull/7", explanation: EXPLAIN });
      expect(await tx.auditLog.count({ where: { orgId: s.org.id, action: "mission.evidence_submitted", target: `${ev.id}:v1` } })).toBe(1);
      expect(await tx.notification.count({ where: { userId: s.mentor.id } })).toBe(1);
    });
  });

  it("rejects invalid input and writes nothing", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "inv");
      const cases: [Record<string, unknown>, string][] = [
        [{ explanation: "too short" }, "50 characters"],
        [{ explanation: "x".repeat(4001) }, "4000"],
        [{ prUrl: "https://github.com/acme/other/pull/7" }, "Acme/api"],
        [{ prUrl: "https://github.com/acme/api/issues/7" }, "pull request link"],
      ];
      for (const [over, msg] of cases) {
        const r = await submitEvidence(tx, s.learner, evidence(s, over));
        expect(r).toMatchObject({ ok: false, error: "invalid" });
        expect(r.ok ? "" : r.message).toContain(msg);
      }
      expect(await tx.missionEvidence.count({ where: { orgId: s.org.id } })).toBe(0);
    });
  });

  it("denies another candidate, another org, and a mission outside the assignment", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "deny");
      const b = await seed(tx, "deny-b");
      expect(await submitEvidence(tx, s.otherLearner, evidence(s))).toMatchObject({ ok: false, error: "not_found" });
      expect(await submitEvidence(tx, b.learner, evidence(s))).toMatchObject({ ok: false, error: "not_found" });
      expect(await submitEvidence(tx, s.learner, evidence(s, { missionId: b.mission.id }))).toMatchObject({ ok: false, error: "not_found" });
      expect(await tx.missionEvidence.count({ where: { orgId: { in: [s.org.id, b.org.id] } } })).toBe(0);
    });
  });

  it("refuses a second submission while one is waiting for review", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "dup");
      await submitted(tx, s);
      expect(await submitEvidence(tx, s.learner, evidence(s))).toMatchObject({ ok: false, error: "conflict" });
      expect(await tx.missionEvidence.count({ where: { orgId: s.org.id } })).toBe(1);
    });
  });

  it("creates version 2 after a revision request, keeps version 1 and stays pinned to the mission version", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "rev");
      const v1 = await submitted(tx, s);
      const before = await tx.missionEvidence.findUniqueOrThrow({ where: { id: v1.id } });
      expect(await decideEvidence(tx, s.mentor, v1.id, { outcome: "REVISION_REQUESTED", reason: "Add a test for the give-up path", criteria: marks(s, false) })).toMatchObject({ ok: true });
      // a newer mission version is published meanwhile; the learner stays on the version they started
      const next = await reviseMission(tx, s.manager, s.mission.id);
      if (!next.ok) throw new Error(next.message);
      expect((await publishMission(tx, s.manager, next.value.id)).ok).toBe(true);
      expect(await submitEvidence(tx, s.learner, evidence(s, { missionId: next.value.id }))).toMatchObject({ ok: false, error: "conflict" });
      const v2 = await submitEvidence(tx, s.learner, evidence(s, { prUrl: "https://github.com/acme/api/pull/8" }));
      expect(v2).toMatchObject({ ok: true, value: { version: 2 } });
      expect(await tx.missionEvidence.findUniqueOrThrow({ where: { id: v1.id } })).toEqual(before);
      // once accepted, nothing more can be submitted
      expect((await decideEvidence(tx, s.mentor, v2.ok ? v2.value.id : "", { outcome: "ACCEPTED", criteria: marks(s) })).ok).toBe(true);
      expect(await submitEvidence(tx, s.learner, evidence(s))).toMatchObject({ ok: false, error: "conflict" });
    });
  });
});

describe("decideEvidence", () => {
  it("records a revision with its reason and per-criterion results, audits and notifies the learner", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "dec");
      const ev = await submitted(tx, s);
      const r = await decideEvidence(tx, s.mentor, ev.id, { outcome: "REVISION_REQUESTED", reason: "Explain why three retries", criteria: [{ criterionId: s.criteria[1].id, met: true }, { criterionId: s.criteria[0].id, met: false, note: "Flow is unclear" }] });
      expect(r).toMatchObject({ ok: true, value: { outcome: "REVISION_REQUESTED" } });
      const d = await tx.missionDecision.findUniqueOrThrow({ where: { evidenceId: ev.id } });
      expect(d).toMatchObject({ reviewerId: s.mentor.id, outcome: "REVISION_REQUESTED", reason: "Explain why three retries", orgId: s.org.id });
      expect(JSON.parse(d.criteria)).toEqual([{ criterionId: s.criteria[0].id, met: false, note: "Flow is unclear" }, { criterionId: s.criteria[1].id, met: true, note: "" }]);
      expect(await tx.auditLog.count({ where: { orgId: s.org.id, action: "mission.evidence_decided", target: `${ev.id}:v1:REVISION_REQUESTED` } })).toBe(1);
      expect(await tx.notification.findFirst({ where: { userId: s.learner.id, title: "Mission revision requested" } })).not.toBeNull();
    });
  });

  it("rejects a revision without a reason and an invalid rubric; nothing is written", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "val");
      const ev = await submitted(tx, s);
      const [c0, c1] = s.criteria;
      const bad: Record<string, unknown>[] = [
        { outcome: "REVISION_REQUESTED", reason: " ", criteria: marks(s, false) },
        { outcome: "ACCEPTED", criteria: [{ criterionId: c0.id, met: true }] },
        { outcome: "ACCEPTED", criteria: [{ criterionId: c0.id, met: true }, { criterionId: c0.id, met: true }] },
        { outcome: "ACCEPTED", criteria: [{ criterionId: c0.id, met: true }, { criterionId: "not-a-criterion", met: true }] },
        { outcome: "ACCEPTED", criteria: [{ criterionId: c0.id, met: false }, { criterionId: c1.id, met: true }] },
        { outcome: "MAYBE", criteria: marks(s) },
      ];
      for (const input of bad) expect(await decideEvidence(tx, s.mentor, ev.id, input)).toMatchObject({ ok: false, error: "invalid" });
      expect(await tx.missionDecision.count({ where: { orgId: s.org.id } })).toBe(0);
      // an unmet optional criterion does not block acceptance
      expect(await decideEvidence(tx, s.mentor, ev.id, { outcome: "ACCEPTED", criteria: [{ criterionId: c0.id, met: true }, { criterionId: c1.id, met: false }] })).toMatchObject({ ok: true });
    });
  });

  it("allows only the assignment's mentor or a manager in the same org", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "auth");
      const b = await seed(tx, "auth-b");
      const ev = await submitted(tx, s);
      const input = { outcome: "ACCEPTED", criteria: marks(s) };
      expect(await decideEvidence(tx, s.otherMentor, ev.id, input)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await decideEvidence(tx, s.learner, ev.id, input)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await decideEvidence(tx, s.otherLearner, ev.id, input)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await decideEvidence(tx, b.manager, ev.id, input)).toMatchObject({ ok: false, error: "not_found" });
      expect(await decideEvidence(tx, b.mentor, ev.id, input)).toMatchObject({ ok: false, error: "not_found" });
      expect(await tx.missionDecision.count({ where: { evidenceId: ev.id } })).toBe(0);
      expect(await decideEvidence(tx, s.manager, ev.id, input)).toMatchObject({ ok: true });
    });
  });

  it("allows one decision per evidence version", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "one");
      const ev = await submitted(tx, s);
      expect((await decideEvidence(tx, s.mentor, ev.id, { outcome: "ACCEPTED", criteria: marks(s) })).ok).toBe(true);
      expect(await decideEvidence(tx, s.manager, ev.id, { outcome: "REVISION_REQUESTED", reason: "Changed my mind here", criteria: marks(s, false) })).toMatchObject({ ok: false, error: "conflict" });
      expect(await tx.missionDecision.count({ where: { evidenceId: ev.id } })).toBe(1);
    });
  });

  it("lets exactly one of two concurrent decisions win (committed data)", async () => {
    const s = await seed(testDb, "race");
    committedOrgs.push(s.org.id);
    const ev = await submitted(testDb, s);
    const results = await Promise.all([
      decideEvidence(testDb, s.mentor, ev.id, { outcome: "ACCEPTED", criteria: marks(s) }),
      decideEvidence(testDb, s.manager, ev.id, { outcome: "REVISION_REQUESTED", reason: "Needs one more test", criteria: marks(s, false) }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)[0]).toMatchObject({ error: "conflict" });
    expect(await testDb.missionDecision.count({ where: { evidenceId: ev.id } })).toBe(1);
    expect(await testDb.auditLog.count({ where: { orgId: s.org.id, action: "mission.evidence_decided" } })).toBe(1);
  });
});


describe("review and learner reads", () => {
  it("scope the queue, the review page and the learner view to the right people", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx, "read");
      const b = await seed(tx, "read-b");
      const ev = await submitted(tx, s);
      const ids = async (me: MissionActor) => (await reviewQueue(tx, me)).map((r) => r.id);
      expect(await ids(s.mentor)).toEqual([ev.id]);
      expect(await ids(s.manager)).toEqual([ev.id]);
      expect(await ids(s.otherMentor)).toEqual([]);
      expect(await ids(b.manager)).toEqual([]);
      expect(await ids(s.learner)).toEqual([]);
      expect(await getEvidenceForReview(tx, s.mentor, ev.id)).toMatchObject({ ok: true, value: { latest: true, learnerName: "CANDIDATE" } });
      expect(await getEvidenceForReview(tx, s.otherMentor, ev.id)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await getEvidenceForReview(tx, b.manager, ev.id)).toMatchObject({ ok: false, error: "not_found" });
      const mine = await learnerMissions(tx, s.learner, s.assignment.id);
      expect(mine.ok && mine.value.map((x) => [x.mission.id, x.history.map((h) => h.version)])).toEqual([[s.mission.id, [1]]]);
      expect(await learnerMissions(tx, s.otherLearner, s.assignment.id)).toMatchObject({ ok: false, error: "not_found" });
      expect(await learnerMissions(tx, b.learner, s.assignment.id)).toMatchObject({ ok: false, error: "not_found" });
      await decideEvidence(tx, s.mentor, ev.id, { outcome: "ACCEPTED", criteria: marks(s) });
      expect(await ids(s.mentor)).toEqual([]);
    });
  });
});