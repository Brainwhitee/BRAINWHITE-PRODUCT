import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { getLearnerNextStep } from "./next-step";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `next-${run}-${n++}` } });
  orgIds.push(org.id);
  return org;
}
async function makeUser(orgId: string, role: string, name = role) {
  return testDb.user.create({ data: { orgId, name, email: `${role}-${run}-${n++}@example.test`, role } });
}

// A path with two mandatory lessons and one optional, plus one task, assigned to a fresh candidate.
async function setup(opts: { mentor?: boolean } = {}) {
  const org = await makeOrg();
  const manager = await makeUser(org.id, "MANAGER");
  const mentor = opts.mentor === false ? null : await makeUser(org.id, "MENTOR", "Mia Mentor");
  const cand = await makeUser(org.id, "CANDIDATE");
  const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Billing", createdBy: manager.id, status: "PUBLISHED" } });
  const s1 = await testDb.pathSection.create({ data: { pathId: path.id, title: "Week 1", order: 1 } });
  const s0 = await testDb.pathSection.create({ data: { pathId: path.id, title: "Week 0", order: 0 } });
  const second = await testDb.pathItem.create({ data: { sectionId: s1.id, type: "TEXT", title: "Second lesson", order: 0 } });
  const first = await testDb.pathItem.create({ data: { sectionId: s0.id, type: "TEXT", title: "First lesson", order: 0 } });
  await testDb.pathItem.create({ data: { sectionId: s0.id, type: "TEXT", title: "Optional", order: 1, mandatory: false } });
  const a = await testDb.assignment.create({
    data: { orgId: org.id, userId: cand.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId: mentor?.id ?? null },
  });
  const task = await testDb.task.create({ data: { orgId: org.id, pathId: path.id, title: "Fix rounding", issueUrl: null } });
  const ta = await testDb.taskAssignment.create({ data: { assignmentId: a.id, taskId: task.id, dueAt: new Date(Date.now() + 86400_000) } });
  const complete = (itemId: string) => testDb.progressEvent.create({ data: { assignmentId: a.id, userId: cand.id, itemId, type: "COMPLETED" } });
  return { org, cand, mentor, a, ta, first, second, complete };
}

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("getLearnerNextStep", () => {
  it("returns none when nothing is assigned", async () => {
    const org = await makeOrg();
    const cand = await makeUser(org.id, "CANDIDATE");
    expect(await getLearnerNextStep(cand)).toEqual({ kind: "none" });
  });

  it("points a fresh learner at the first mandatory lesson in section order, with the mentor", async () => {
    const { cand, first } = await setup();
    const s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action).toEqual({ kind: "lesson", itemId: first.id, itemTitle: "First lesson", sectionTitle: "Week 0", started: false });
    expect(s.lessonsCompleted).toBe(0);
    expect(s.lessonsTotal).toBe(2);
    expect(s.openTasks).toBe(1);
    expect(s.mentor?.name).toBe("Mia Mentor");
  });

  it("resumes a returning learner at the next unread lesson after progress is persisted", async () => {
    const { cand, first, second, complete } = await setup();
    await complete(first.id);
    const s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action).toMatchObject({ kind: "lesson", itemId: second.id, started: true });
    expect(s.lessonsCompleted).toBe(1);
  });

  it("moves to the open task once lessons are done, and reports the linked PR", async () => {
    const { org, cand, ta, first, second, complete } = await setup();
    await complete(first.id);
    await complete(second.id);
    let s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action).toMatchObject({ kind: "task", task: { taskAssignmentId: ta.id, pr: null } });

    await testDb.pullRequest.create({ data: { orgId: org.id, repoFullName: `acme/billing-${run}`, number: 7, title: "Fix", taskAssignmentId: ta.id } });
    await testDb.taskAssignment.update({ where: { id: ta.id }, data: { status: "IN_REVIEW" } });
    s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action).toMatchObject({ kind: "review", task: { pr: { number: 7, state: "open" } } });
  });

  it("puts a blocked task ahead of unread lessons, then requested changes", async () => {
    const { cand, ta } = await setup();
    await testDb.taskAssignment.update({ where: { id: ta.id }, data: { status: "BLOCKED", blockedReason: "No DB access", blockedSince: new Date() } });
    let s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action).toMatchObject({ kind: "blocked", task: { blockedReason: "No DB access" } });

    await testDb.taskAssignment.update({ where: { id: ta.id }, data: { status: "CHANGES_REQUESTED" } });
    s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action.kind).toBe("changes");
  });

  it("reports done when lessons are complete and no task is open", async () => {
    const { cand, ta, first, second, complete } = await setup();
    await complete(first.id);
    await complete(second.id);
    await testDb.taskAssignment.update({ where: { id: ta.id }, data: { status: "DONE" } });
    const s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.action).toEqual({ kind: "done" });
    expect(s.openTasks).toBe(0);
  });

  it("returns a null mentor when none is assigned or the mentor is in another org", async () => {
    const { cand, a } = await setup({ mentor: false });
    let s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.mentor).toBeNull();

    const other = await makeOrg();
    const foreign = await makeUser(other.id, "MENTOR");
    await testDb.assignment.update({ where: { id: a.id }, data: { mentorId: foreign.id } });
    s = await getLearnerNextStep(cand);
    if (s.kind !== "assignment") throw new Error("expected assignment");
    expect(s.mentor).toBeNull();
  });

  it("never returns an assignment from another organisation", async () => {
    const { a } = await setup();
    const other = await makeOrg();
    const outsider = await makeUser(other.id, "CANDIDATE");
    // Same user id, wrong org: a forged row pointing at the outsider in org A must not leak.
    await testDb.assignment.update({ where: { id: a.id }, data: { userId: outsider.id } });
    expect(await getLearnerNextStep(outsider)).toEqual({ kind: "none" });
  });
});
