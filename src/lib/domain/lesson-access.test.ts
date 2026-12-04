import { describe, it, expect } from "vitest";
import { runInTransaction, type TestTransactionClient } from "tests/setup";
import { lessonAccess } from "@/lib/domain/lesson-access";

async function seed(tx: TestTransactionClient, tag: string) {
  const stamp = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const org = await tx.organisation.create({ data: { name: `Org ${tag}`, slug: `la-${stamp}` } });
  const mk = (role: string, n = "") =>
    tx.user.create({ data: { orgId: org.id, name: `${role}${n}`, email: `${stamp}-${role}${n}@example.com`, role } });
  const owner = await mk("OWNER");
  const manager = await mk("MANAGER");
  const mentor = await mk("MENTOR", "1");
  const otherMentor = await mk("MENTOR", "2");
  const learner = await mk("CANDIDATE", "1");
  const otherLearner = await mk("CANDIDATE", "2");
  const path = await tx.learningPath.create({ data: { orgId: org.id, createdBy: manager.id, title: "T", type: "NEW_PROJECT" } });
  const mkAssignment = (userId: string, mentorId: string) =>
    tx.assignment.create({ data: { orgId: org.id, userId, mentorId, pathId: path.id, pathVersion: 1, startDate: new Date() } });
  const mine = await mkAssignment(learner.id, mentor.id);
  const theirs = await mkAssignment(otherLearner.id, otherMentor.id);
  return { owner, manager, mentor, otherMentor, learner, otherLearner, mine, theirs };
}

describe("lessonAccess", () => {
  it("lets the assigned mentor preview their own learner's lesson", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "a");
      expect(await lessonAccess(tx, a.mentor, a.mine.id)).toBe("preview");
    });
  });

  it("denies a mentor access to another mentor's learner", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "a");
      expect(await lessonAccess(tx, a.mentor, a.theirs.id)).toBe("not_found");
      expect(await lessonAccess(tx, a.otherMentor, a.mine.id)).toBe("not_found");
    });
  });

  it("denies every role in another org, indistinguishable from a missing assignment", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "a");
      const b = await seed(tx, "b");
      for (const outsider of [b.owner, b.manager, b.mentor, b.learner]) {
        expect(await lessonAccess(tx, outsider, a.mine.id)).toBe("not_found");
      }
      expect(await lessonAccess(tx, a.manager, "does-not-exist")).toBe("not_found");
    });
  });

  it("keeps candidates to their own assignment and lets path managers preview any in their org", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "a");
      expect(await lessonAccess(tx, a.learner, a.mine.id)).toBe("learner");
      expect(await lessonAccess(tx, a.learner, a.theirs.id)).toBe("not_found");
      expect(await lessonAccess(tx, a.owner, a.mine.id)).toBe("preview");
      expect(await lessonAccess(tx, a.manager, a.theirs.id)).toBe("preview");
    });
  });

  it("reads the mentor from the database, so reassigning the mentor revokes preview", async () => {
    await runInTransaction(async (tx) => {
      const a = await seed(tx, "a");
      await tx.assignment.update({ where: { id: a.mine.id }, data: { mentorId: a.otherMentor.id } });
      expect(await lessonAccess(tx, a.mentor, a.mine.id)).toBe("not_found");
      expect(await lessonAccess(tx, a.otherMentor, a.mine.id)).toBe("preview");
    });
  });
});
