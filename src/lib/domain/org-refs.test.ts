import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { orgMentorOrNull, orgRepoOrNull, orgReviewerOrNull } from "./org-refs";
import { createAssignment } from "./assign";
import { parseIssueUrl } from "./issues";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `orf-${run}-${tag}` } });
  orgIds.push(org.id);
  const user = (role: string, status = "ACTIVE") =>
    testDb.user.create({ data: { orgId: org.id, name: `${tag}-${role}`, email: `${tag}-${role}-${status}-${run}-${n++}@example.test`, role, status } });
  const project = await testDb.project.create({ data: { orgId: org.id, name: `proj-${tag}` } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: `repo-${tag}`, source: "github", location: `o/${tag}` } });
  const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: (await user("OWNER")).id, title: `Path ${tag}`, status: "PUBLISHED" } });
  return { org, user, repo, path };
}

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("org-scoped reference helpers", () => {
  it("accepts same-org mentor roles and repo", async () => {
    const a = await makeOrg("a");
    for (const role of ["OWNER", "MANAGER", "MENTOR"]) {
      const u = await a.user(role);
      expect(await orgMentorOrNull(a.org.id, u.id)).toEqual({ id: u.id, name: u.name });
      expect(await orgReviewerOrNull(a.org.id, u.id)).not.toBeNull();
    }
    expect(await orgRepoOrNull(a.org.id, a.repo.id)).toEqual({ id: a.repo.id, name: a.repo.name });
  });

  it("rejects ids from another organisation", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const foreign = await b.user("MANAGER");
    expect(await orgMentorOrNull(a.org.id, foreign.id)).toBeNull();
    expect(await orgReviewerOrNull(a.org.id, foreign.id)).toBeNull();
    expect(await orgRepoOrNull(a.org.id, b.repo.id)).toBeNull();
  });

  it("rejects nonexistent, empty, candidate and deactivated users", async () => {
    const a = await makeOrg("a");
    expect(await orgMentorOrNull(a.org.id, "does-not-exist")).toBeNull();
    expect(await orgMentorOrNull(a.org.id, "")).toBeNull();
    expect(await orgMentorOrNull(a.org.id, null)).toBeNull();
    expect(await orgRepoOrNull(a.org.id, "does-not-exist")).toBeNull();
    expect(await orgMentorOrNull(a.org.id, (await a.user("CANDIDATE")).id)).toBeNull();
    expect(await orgMentorOrNull(a.org.id, (await a.user("MENTOR", "DEACTIVATED")).id)).toBeNull();
    expect(await orgReviewerOrNull(a.org.id, (await a.user("CANDIDATE")).id)).toBeNull();
  });
});

describe("createAssignment org scoping", () => {
  const start = new Date("2027-01-04T00:00:00Z");

  it("creates the assignment and notifies the same-org mentor", async () => {
    const a = await makeOrg("a");
    const cand = await a.user("CANDIDATE");
    const mentor = await a.user("MENTOR");
    const asg = await createAssignment({ orgId: a.org.id, userId: cand.id, pathId: a.path.id, startDate: start, mentorId: mentor.id, assignerName: "Boss" });
    const row = await testDb.assignment.findUniqueOrThrow({ where: { id: asg.id } });
    expect(row.mentorId).toBe(mentor.id);
    expect(await testDb.notification.count({ where: { userId: mentor.id } })).toBe(1);
  });

  it("refuses a foreign-org mentor: no assignment, no notification", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const cand = await a.user("CANDIDATE");
    const foreign = await b.user("MANAGER");
    await expect(
      createAssignment({ orgId: a.org.id, userId: cand.id, pathId: a.path.id, startDate: start, mentorId: foreign.id, assignerName: "Boss" }),
    ).rejects.toThrow(/Mentor must be/);
    expect(await testDb.assignment.count({ where: { userId: cand.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: foreign.id } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: cand.id } })).toBe(0);
  });

  it("refuses candidate and deactivated mentors", async () => {
    const a = await makeOrg("a");
    const cand = await a.user("CANDIDATE");
    for (const bad of [await a.user("CANDIDATE"), await a.user("MENTOR", "DEACTIVATED")])
      await expect(
        createAssignment({ orgId: a.org.id, userId: cand.id, pathId: a.path.id, startDate: start, mentorId: bad.id, assignerName: "Boss" }),
      ).rejects.toThrow(/Mentor must be/);
    expect(await testDb.assignment.count({ where: { userId: cand.id } })).toBe(0);
  });

  it("refuses a path or user from another organisation", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const candA = await a.user("CANDIDATE");
    const candB = await b.user("CANDIDATE");
    await expect(createAssignment({ orgId: a.org.id, userId: candA.id, pathId: b.path.id, startDate: start, assignerName: "Boss" })).rejects.toThrow(/Path not found/);
    await expect(createAssignment({ orgId: a.org.id, userId: candB.id, pathId: a.path.id, startDate: start, assignerName: "Boss" })).rejects.toThrow(/User not found/);
    expect(await testDb.assignment.count({ where: { orgId: { in: [a.org.id, b.org.id] } } })).toBe(0);
  });

  it("allows no mentor", async () => {
    const a = await makeOrg("a");
    const cand = await a.user("CANDIDATE");
    const asg = await createAssignment({ orgId: a.org.id, userId: cand.id, pathId: a.path.id, startDate: start, mentorId: null, assignerName: "Boss" });
    expect((await testDb.assignment.findUniqueOrThrow({ where: { id: asg.id } })).mentorId).toBeNull();
  });
});

describe("parseIssueUrl", () => {
  it("accepts a GitHub issue URL and returns a canonical url", () => {
    expect(parseIssueUrl("https://github.com/o/r/issues/12")).toEqual({ repo: "o/r", number: 12, url: "https://github.com/o/r/issues/12" });
    expect(parseIssueUrl("  https://github.com/o/r/issues/12#issuecomment-1 ")?.url).toBe("https://github.com/o/r/issues/12");
    expect(parseIssueUrl("https://github.com/o/r/issues/12?x=1")?.url).toBe("https://github.com/o/r/issues/12");
  });

  it("rejects look-alike, non-https and non-GitHub URLs", () => {
    for (const bad of [
      "javascript:alert(1)//github.com/o/r/issues/1",
      "https://evil.com/github.com/o/r/issues/1",
      "https://evil.com/?u=https://github.com/o/r/issues/1",
      "https://github.com.evil.com/o/r/issues/1",
      "http://github.com/o/r/issues/1",
      "https://gitlab.com/o/r/issues/1",
      "https://github.com/o/r/pull/1",
      "https://github.com/o/r/issues/12abc",
      "https://github.com/../r/issues/1",
      "github.com/o/r/issues/1",
      "",
    ])
      expect(parseIssueUrl(bad), bad).toBeNull();
  });
});
