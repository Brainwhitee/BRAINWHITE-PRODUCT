import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { listMyLearners, listWaitingForReview } from "./review-queue";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `rq-${run}-${tag}-${n++}` } });
  orgIds.push(org.id);
  const user = (role: string, name = `${tag}-${role}`) =>
    testDb.user.create({ data: { orgId: org.id, name, email: `${tag}-${role}-${run}-${n++}@example.test`, role } });
  const owner = await user("OWNER");
  const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: owner.id, title: `Path ${tag}`, status: "PUBLISHED" } });
  const section = await testDb.pathSection.create({ data: { pathId: path.id, title: "Basics" } });
  const items = await Promise.all(
    [true, true, false].map((mandatory, i) => testDb.pathItem.create({ data: { sectionId: section.id, type: "READ", title: `Item ${i}`, mandatory } })),
  );
  const assign = async (learnerName: string, mentorId: string | null, status = "ACTIVE") => {
    const learner = await user("CANDIDATE", learnerName);
    return testDb.assignment.create({ data: { orgId: org.id, userId: learner.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId, status } });
  };
  const task = (reviewerId: string | null) => testDb.task.create({ data: { orgId: org.id, pathId: path.id, title: `Task ${n++}`, reviewerId } });
  const taskAssignment = (assignmentId: string, taskId: string, status: string) =>
    testDb.taskAssignment.create({ data: { assignmentId, taskId, status, dueAt: new Date(Date.now() + 86400_000) } });
  return { org, user, path, items, assign, task, taskAssignment };
}

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("listMyLearners", () => {
  it("returns only my active learners in my org, with mandatory-item progress", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const me = await a.user("MENTOR");
    const otherMentor = await a.user("MENTOR");

    const mine = await a.assign("Ada", me.id);
    await a.assign("Done learner", me.id, "COMPLETED");
    await a.assign("Someone else's", otherMentor.id);
    await a.assign("Unmentored", null);
    // Same mentor id on a foreign-org row must never leak in.
    await testDb.assignment.create({
      data: { orgId: b.org.id, userId: (await b.user("CANDIDATE")).id, pathId: b.path.id, pathVersion: 1, startDate: new Date(), mentorId: me.id },
    });

    // One mandatory item completed twice (deduplicated), plus the optional item (not counted).
    const learnerId = mine.userId;
    for (const item of [a.items[0], a.items[0], a.items[2]])
      await testDb.progressEvent.create({ data: { assignmentId: mine.id, userId: learnerId, itemId: item.id, type: "COMPLETED" } });
    await testDb.progressEvent.create({ data: { assignmentId: mine.id, userId: learnerId, itemId: a.items[1].id, type: "OPENED" } });

    const page = await listMyLearners(a.org.id, me.id);
    expect(page.hasMore).toBe(false);
    expect(page.rows).toEqual([
      expect.objectContaining({ assignmentId: mine.id, name: "Ada", pathTitle: "Path a", completedItems: 1, totalItems: 2, progressPct: 50 }),
    ]);
    expect(await listMyLearners(b.org.id, otherMentor.id)).toEqual({ rows: [], hasMore: false });
  });

  it("caps the list and reports that more rows exist", async () => {
    const a = await makeOrg("a");
    const me = await a.user("MENTOR");
    for (const name of ["L1", "L2", "L3"]) await a.assign(name, me.id);
    const page = await listMyLearners(a.org.id, me.id, 2);
    expect(page.rows).toHaveLength(2);
    expect(page.hasMore).toBe(true);
  });
});

describe("listWaitingForReview", () => {
  it("returns in-review tasks where I am reviewer or mentor, scoped to my org", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const me = await a.user("MENTOR");
    const other = await a.user("MENTOR");

    const mentee = await a.assign("Mentee", me.id);
    const othersMentee = await a.assign("Other mentee", other.id);

    const asMentor = await a.taskAssignment(mentee.id, (await a.task(null)).id, "IN_REVIEW");
    const asReviewer = await a.taskAssignment(othersMentee.id, (await a.task(me.id)).id, "IN_REVIEW");
    await a.taskAssignment(mentee.id, (await a.task(null)).id, "IN_PROGRESS");
    await a.taskAssignment(othersMentee.id, (await a.task(other.id)).id, "IN_REVIEW");
    // Foreign org row whose ids point at me must not appear.
    const foreign = await testDb.assignment.create({
      data: { orgId: b.org.id, userId: (await b.user("CANDIDATE")).id, pathId: b.path.id, pathVersion: 1, startDate: new Date(), mentorId: me.id },
    });
    await b.taskAssignment(foreign.id, (await b.task(me.id)).id, "IN_REVIEW");

    await testDb.pullRequest.create({
      data: { orgId: a.org.id, repoFullName: `acme/${run}`, number: 7, title: "Add feature", state: "open", taskAssignmentId: asMentor.id },
    });
    await testDb.pullRequest.create({
      data: { orgId: a.org.id, repoFullName: `acme/${run}`, number: 3, title: "Old attempt", state: "closed", taskAssignmentId: asReviewer.id },
    });

    const page = await listWaitingForReview(a.org.id, me.id);
    const byId = new Map(page.rows.map((r) => [r.taskAssignmentId, r]));
    expect([...byId.keys()].sort()).toEqual([asMentor.id, asReviewer.id].sort());
    expect(byId.get(asMentor.id)).toMatchObject({
      learnerName: "Mentee",
      pr: { number: 7, title: "Add feature", url: `https://github.com/acme/${run}/pull/7` },
    });
    expect(byId.get(asReviewer.id)).toMatchObject({ learnerName: "Other mentee", pr: null });
    expect(await listWaitingForReview(b.org.id, other.id)).toEqual({ rows: [], hasMore: false });
  });
});
