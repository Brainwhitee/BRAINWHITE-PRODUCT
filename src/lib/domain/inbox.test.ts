import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { INBOX_PAGE_SIZE, listNotifications, listOpenBlockers } from "./inbox";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `inbox-${run}-${n++}` } });
  orgIds.push(org.id);
  return org;
}
const makeUser = (orgId: string, role: string, name = role) =>
  testDb.user.create({ data: { orgId, name, email: `${role}-${run}-${n++}@example.test`, role } });

async function blockedTask(orgId: string, learnerId: string, mentorId: string | null, createdBy: string, reason: string) {
  const path = await testDb.learningPath.create({ data: { orgId, title: `P ${n++}`, createdBy } });
  const a = await testDb.assignment.create({ data: { orgId, userId: learnerId, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId } });
  const task = await testDb.task.create({ data: { orgId, title: `Task ${reason}` } });
  const ta = await testDb.taskAssignment.create({
    data: { assignmentId: a.id, taskId: task.id, dueAt: new Date(), status: "BLOCKED", blockedReason: reason, blockedSince: new Date() },
  });
  return { a, ta };
}

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("listNotifications", () => {
  it("returns only the caller's notifications, newest first, paginated, with an unread count", async () => {
    const org = await makeOrg();
    const me = await makeUser(org.id, "MENTOR");
    const colleague = await makeUser(org.id, "MENTOR");
    const base = Date.now() - 100_000;
    await testDb.notification.createMany({
      data: Array.from({ length: INBOX_PAGE_SIZE + 3 }, (_, i) => ({
        userId: me.id, title: `n${i}`, body: "", createdAt: new Date(base + i * 1000), readAt: i < 5 ? new Date() : null,
      })),
    });
    await testDb.notification.create({ data: { userId: colleague.id, title: "not mine", body: "" } });

    const p1 = await listNotifications(me, 1);
    expect(p1.items).toHaveLength(INBOX_PAGE_SIZE);
    expect(p1.items[0].title).toBe(`n${INBOX_PAGE_SIZE + 2}`);
    expect(p1.hasNext).toBe(true);
    expect(p1.unread).toBe(INBOX_PAGE_SIZE + 3 - 5);
    const p2 = await listNotifications(me, 2);
    expect(p2.items.map((i) => i.title)).toEqual(["n2", "n1", "n0"]);
    expect(p2.hasNext).toBe(false);
    expect([...p1.items, ...p2.items].some((i) => i.title === "not mine")).toBe(false);
  });

  it("returns nothing when the caller's org does not match (cross-org)", async () => {
    const org = await makeOrg();
    const other = await makeOrg();
    const me = await makeUser(org.id, "MANAGER");
    await testDb.notification.create({ data: { userId: me.id, title: "t", body: "" } });
    const r = await listNotifications({ ...me, orgId: other.id }, 1);
    expect(r.items).toHaveLength(0);
    expect(r.unread).toBe(0);
  });
});

describe("listOpenBlockers", () => {
  it("shows a mentor only the blockers on assignments they mentor", async () => {
    const org = await makeOrg();
    const manager = await makeUser(org.id, "MANAGER");
    const mentor = await makeUser(org.id, "MENTOR");
    const otherMentor = await makeUser(org.id, "MENTOR");
    const l1 = await makeUser(org.id, "CANDIDATE", "Lena");
    const l2 = await makeUser(org.id, "CANDIDATE", "Omar");
    const mine = await blockedTask(org.id, l1.id, mentor.id, manager.id, "no access");
    await blockedTask(org.id, l2.id, otherMentor.id, manager.id, "flaky tests");

    const r = await listOpenBlockers(mentor);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ taskAssignmentId: mine.ta.id, assignmentId: mine.a.id, learnerName: "Lena", reason: "no access" });
  });

  it("shows owners and managers every blocker in their org and none from other orgs", async () => {
    const org = await makeOrg();
    const other = await makeOrg();
    const manager = await makeUser(org.id, "MANAGER");
    const owner = await makeUser(org.id, "OWNER");
    const l1 = await makeUser(org.id, "CANDIDATE");
    await blockedTask(org.id, l1.id, null, manager.id, "a");
    await blockedTask(org.id, l1.id, null, manager.id, "b");
    const otherManager = await makeUser(other.id, "MANAGER");
    const outsider = await makeUser(other.id, "CANDIDATE");
    await blockedTask(other.id, outsider.id, null, otherManager.id, "foreign");

    expect((await listOpenBlockers(manager)).map((b) => b.reason).sort()).toEqual(["a", "b"]);
    expect(await listOpenBlockers(owner)).toHaveLength(2);
    expect((await listOpenBlockers(otherManager)).map((b) => b.reason)).toEqual(["foreign"]);
  });

  it("drops a task once it is unblocked", async () => {
    const org = await makeOrg();
    const manager = await makeUser(org.id, "MANAGER");
    const l1 = await makeUser(org.id, "CANDIDATE");
    const { ta } = await blockedTask(org.id, l1.id, null, manager.id, "a");
    await testDb.taskAssignment.update({ where: { id: ta.id }, data: { status: "IN_PROGRESS" } });
    expect(await listOpenBlockers(manager)).toHaveLength(0);
  });
});
