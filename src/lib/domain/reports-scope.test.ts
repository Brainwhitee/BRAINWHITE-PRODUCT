import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { orgRecipients } from "./org-refs";
import { generateReport } from "./reports";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `rsc-${run}-${tag}` } });
  orgIds.push(org.id);
  const mk = (role: string, status = "ACTIVE") =>
    testDb.user.create({ data: { orgId: org.id, name: `${tag}-${role}`, email: `${tag}-${role}-${status}-${run}-${n++}@example.test`, role, status } });
  return { org, mk };
}

afterEach(async () => {
  await testDb.assignment.deleteMany({ where: { orgId: { in: orgIds } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("orgRecipients", () => {
  it("returns active same-organisation users only, once each", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const mine = await a.mk("MENTOR");
    const inactive = await a.mk("MENTOR", "DEACTIVATED");
    const foreign = await b.mk("MENTOR");
    const got = await orgRecipients(a.org.id, [mine.id, mine.id, inactive.id, foreign.id, null, undefined, "missing"]);
    expect(got.map((u) => u.id)).toEqual([mine.id]);
    expect(await orgRecipients(a.org.id, [])).toEqual([]);
  });
});

describe("generateReport recipients", () => {
  async function setup(mentorOrg: "same" | "foreign") {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const creator = await a.mk("OWNER");
    const candidate = await a.mk("CANDIDATE");
    const mentor = mentorOrg === "same" ? await a.mk("MENTOR") : await b.mk("MENTOR");
    const path = await testDb.learningPath.create({ data: { orgId: a.org.id, createdBy: creator.id, title: "P", status: "PUBLISHED" } });
    const assignment = await testDb.assignment.create({
      data: { orgId: a.org.id, userId: candidate.id, pathId: path.id, pathVersion: 1, startDate: new Date(Date.now() - 8 * 86_400_000), mentorId: mentor.id },
    });
    return { a, b, creator, mentor, assignment };
  }

  it("emails and notifies the path creator and a same-organisation mentor", async () => {
    const { a, creator, mentor, assignment } = await setup("same");
    const report = await generateReport(assignment.id, "WEEKLY");
    expect((await testDb.report.findUniqueOrThrow({ where: { id: report.id } })).sentAt).not.toBeNull();
    const sent = await testDb.emailLog.findMany({ where: { orgId: a.org.id } });
    expect(sent.map((e) => e.to).sort()).toEqual([creator.email, mentor.email].sort());
    expect(await testDb.notification.count({ where: { userId: { in: [creator.id, mentor.id] } } })).toBe(2);
  });

  it("sends nothing to a mentor id from another organisation, but still reaches the creator", async () => {
    const { a, creator, mentor, assignment } = await setup("foreign");
    await generateReport(assignment.id, "WEEKLY");
    const sent = await testDb.emailLog.findMany({ where: { orgId: a.org.id } });
    expect(sent.map((e) => e.to)).toEqual([creator.email]);
    expect(await testDb.emailLog.count({ where: { to: mentor.email } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: mentor.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: creator.id } })).toBe(1);
  });
});
