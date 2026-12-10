import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { firstRunChecklist } from "./first-run";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `frc-${run}-${n++}` } });
  orgIds.push(org.id);
  return org;
}
const makeUser = (orgId: string, role: string, status = "ACTIVE") =>
  testDb.user.create({ data: { orgId, name: role, email: `${role}-${run}-${n++}@example.test`, role, status } });
const invite = (orgId: string, invitedBy: string, role: string, expiresAt = new Date(Date.now() + 86400_000)) =>
  testDb.invitation.create({ data: { orgId, email: `inv-${run}-${n++}@example.test`, role, tokenHash: `h-${run}-${n++}`, expiresAt, invitedBy } });
const doneMap = (steps: { key: string; done: boolean }[] | null) => Object.fromEntries((steps ?? []).map((s) => [s.key, s.done]));

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("firstRunChecklist", () => {
  it("shows every step open for a brand-new workspace, with links", async () => {
    const org = await makeOrg();
    const owner = await makeUser(org.id, "OWNER");
    const steps = await firstRunChecklist(owner);
    expect(steps?.map((s) => [s.key, s.done, s.href])).toEqual([
      ["github", false, "/projects"],
      ["repo", false, "/projects"],
      ["path", false, "/paths"],
      ["mentor", false, "/team"],
      ["learner", false, "/team"],
    ]);
  });

  it("is hidden from mentors and candidates", async () => {
    const org = await makeOrg();
    expect(await firstRunChecklist(await makeUser(org.id, "MENTOR"))).toBeNull();
    expect(await firstRunChecklist(await makeUser(org.id, "CANDIDATE"))).toBeNull();
  });

  it("ticks steps from persisted rows and ignores drafts, failed imports and expired invites", async () => {
    const org = await makeOrg();
    const manager = await makeUser(org.id, "MANAGER");
    const project = await testDb.project.create({ data: { orgId: org.id, name: "Billing" } });
    await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "billing", source: "github", location: "acme/billing", syncStatus: "FAILED" } });
    await testDb.learningPath.create({ data: { orgId: org.id, title: "Draft", createdBy: manager.id } });
    await invite(org.id, manager.id, "MENTOR", new Date(Date.now() - 1000));
    await makeUser(org.id, "CANDIDATE", "DEACTIVATED");
    expect(doneMap(await firstRunChecklist(manager))).toEqual({ github: false, repo: false, path: false, mentor: false, learner: false });

    await testDb.organisation.update({ where: { id: org.id }, data: { githubInstallationId: "123" } });
    await testDb.repository.updateMany({ where: { orgId: org.id }, data: { syncStatus: "HEALTHY" } });
    await testDb.learningPath.updateMany({ where: { orgId: org.id }, data: { status: "PUBLISHED" } });
    await invite(org.id, manager.id, "MENTOR");
    expect(doneMap(await firstRunChecklist(manager))).toEqual({ github: true, repo: true, path: true, mentor: true, learner: false });
  });

  it("disappears once every step is done (token fallback, active mentor, pending learner invite)", async () => {
    const org = await makeOrg();
    const owner = await makeUser(org.id, "OWNER");
    await testDb.organisation.update({ where: { id: org.id }, data: { githubTokenEnc: "enc" } });
    const project = await testDb.project.create({ data: { orgId: org.id, name: "Billing" } });
    await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "b", source: "github", location: "acme/b", syncStatus: "HEALTHY" } });
    await testDb.learningPath.create({ data: { orgId: org.id, title: "P", createdBy: owner.id, status: "PUBLISHED" } });
    await makeUser(org.id, "MENTOR");
    await invite(org.id, owner.id, "CANDIDATE");
    expect(await firstRunChecklist(owner)).toBeNull();
  });

  it("does not count another organisation's setup (cross-org)", async () => {
    const done = await makeOrg();
    const owner = await makeUser(done.id, "OWNER");
    await testDb.organisation.update({ where: { id: done.id }, data: { githubInstallationId: "9" } });
    const project = await testDb.project.create({ data: { orgId: done.id, name: "X" } });
    await testDb.repository.create({ data: { orgId: done.id, projectId: project.id, name: "x", source: "github", location: "a/x", syncStatus: "HEALTHY" } });
    await testDb.learningPath.create({ data: { orgId: done.id, title: "P", createdBy: owner.id, status: "PUBLISHED" } });
    await makeUser(done.id, "MENTOR");
    await makeUser(done.id, "CANDIDATE");

    const fresh = await makeOrg();
    const newOwner = await makeUser(fresh.id, "OWNER");
    expect(Object.values(doneMap(await firstRunChecklist(newOwner))).every((d) => d === false)).toBe(true);
  });
});
