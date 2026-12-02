import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() })); // framework cache, needs a request context

import { decideEvidenceAction, submitEvidenceAction } from "./evidence-actions";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const EXPLAIN = "Changed the retry loop in the worker; added a test that fails three times and then succeeds, and checked logs.";

async function makeOrg() {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `evact-${s}` } });
  created.push(org.id);
  const mk = (role: string) => testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.com`, role } });
  const [manager, mentor, learner] = [await mk("MANAGER"), await mk("MENTOR"), await mk("CANDIDATE")];
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "github", location: "acme/api", lastSyncedSha: "abc1234" } });
  const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Path", createdBy: manager.id } });
  const assignment = await testDb.assignment.create({ data: { orgId: org.id, userId: learner.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId: mentor.id } });
  const mission = await testDb.mission.create({
    data: {
      orgId: org.id, lineageId: `l-${s}`, status: "PUBLISHED", repoId: repo.id, pathId: path.id, ownerId: manager.id, mentorId: mentor.id,
      title: "Fix retries", taskTitle: "Retry webhooks", taskDescription: "d", sourceSha: "abc1234", publishedAt: new Date(),
      criteria: { create: [{ orgId: org.id, text: "Explains the flow", required: true, order: 0 }] },
    },
    include: { criteria: true },
  });
  return { org, manager, mentor, learner, assignment, mission };
}
type Org = Awaited<ReturnType<typeof makeOrg>>;
async function login(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}
const fd = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const submitForm = (o: Org) => fd({ assignmentId: o.assignment.id, missionId: o.mission.id, prUrl: "https://github.com/acme/api/pull/3", explanation: EXPLAIN });
const redirectTarget = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? "";
  }
  return "";
};

beforeEach(() => { sessionToken = undefined; });
afterEach(async () => {
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("evidence actions", () => {
  it("redirect an unauthenticated caller to login and write nothing", async () => {
    const o = await makeOrg();
    expect(await redirectTarget(submitEvidenceAction(undefined, submitForm(o)))).toContain("/login");
    expect(await redirectTarget(decideEvidenceAction(undefined, fd({ evidenceId: "x", outcome: "ACCEPTED" })))).toContain("/login");
    expect(await testDb.missionEvidence.count({ where: { orgId: o.org.id } })).toBe(0);
  });

  it("learner submits, mentor requests a revision from the form fields, learner sees version 2 open", async () => {
    const o = await makeOrg();
    await login(o.learner.id);
    expect(await submitEvidenceAction(undefined, submitForm(o))).toMatchObject({ success: true });
    const ev = await testDb.missionEvidence.findFirstOrThrow({ where: { orgId: o.org.id } });
    expect(ev).toMatchObject({ version: 1, learnerId: o.learner.id, prUrl: "https://github.com/acme/api/pull/3" });

    // a candidate cannot reach the review action at all
    expect(await redirectTarget(decideEvidenceAction(undefined, fd({ evidenceId: ev.id, outcome: "ACCEPTED", criterionId: o.mission.criteria[0].id })))).toContain("/learn");

    await login(o.mentor.id);
    const c = o.mission.criteria[0].id;
    expect(await decideEvidenceAction(undefined, fd({ evidenceId: ev.id, outcome: "REVISION_REQUESTED", reason: "", criterionId: c }))).toMatchObject({ error: expect.stringContaining("what needs to change") });
    expect(await decideEvidenceAction(undefined, fd({ evidenceId: ev.id, outcome: "ACCEPTED", criterionId: c }))).toMatchObject({ error: expect.stringContaining("required criterion") });
    expect(await decideEvidenceAction(undefined, fd({ evidenceId: ev.id, outcome: "REVISION_REQUESTED", reason: "Add a test for the give-up path", criterionId: c, [`note:${c}`]: "Close" }))).toMatchObject({ success: true });
    const d = await testDb.missionDecision.findUniqueOrThrow({ where: { evidenceId: ev.id } });
    expect(JSON.parse(d.criteria)).toEqual([{ criterionId: c, met: false, note: "Close" }]);
    expect(await testDb.notification.count({ where: { userId: o.learner.id, title: "Mission revision requested" } })).toBe(1);

    await login(o.learner.id);
    expect(await submitEvidenceAction(undefined, submitForm(o))).toMatchObject({ success: true, message: expect.stringContaining("Version 2") });
  });

  it("mentor accepts with the criterion checked; a manager from another org cannot", async () => {
    const o = await makeOrg();
    const b = await makeOrg();
    await login(o.learner.id);
    await submitEvidenceAction(undefined, submitForm(o));
    const ev = await testDb.missionEvidence.findFirstOrThrow({ where: { orgId: o.org.id } });
    const c = o.mission.criteria[0].id;
    await login(b.manager.id);
    expect(await decideEvidenceAction(undefined, fd({ evidenceId: ev.id, outcome: "ACCEPTED", criterionId: c, [`met:${c}`]: "on" }))).toMatchObject({ error: "Submission not found" });
    await login(o.mentor.id);
    expect(await decideEvidenceAction(undefined, fd({ evidenceId: ev.id, outcome: "ACCEPTED", criterionId: c, [`met:${c}`]: "on" }))).toMatchObject({ success: true });
    expect(await testDb.missionDecision.findUniqueOrThrow({ where: { evidenceId: ev.id } })).toMatchObject({ outcome: "ACCEPTED", reviewerId: o.mentor.id });
  });
});
