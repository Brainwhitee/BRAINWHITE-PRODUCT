import { describe, it, expect, afterEach } from "vitest";
import { testDb } from "../../../tests/setup";
import { linkVerifiedGithub } from "./github-link";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];

async function makeUser(tag: string, extra: { githubUserId?: string; githubUsername?: string } = {}) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `ghl-${run}-${tag}` } });
  orgIds.push(org.id);
  return testDb.user.create({
    data: { orgId: org.id, name: tag, email: `${tag}-${run}@example.test`, role: "CANDIDATE", ...extra },
  });
}

const identity = (id: string, login: string) => ({
  id,
  login,
  email: `${login.toLowerCase()}@users.noreply.github.com`,
  tokenEnc: "enc-token",
});

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("linkVerifiedGithub", () => {
  it("links a verified identity and persists user and OAuth account", async () => {
    const u = await makeUser("a");
    const gid = `gh-${run}-1`;
    expect(await linkVerifiedGithub(u.id, identity(gid, `Alice${run}`))).toEqual({ ok: true });
    const row = await testDb.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.githubUserId).toBe(gid);
    expect(row.githubUsername).toBe(`Alice${run}`);
    expect(row.githubTokenEnc).toBe("enc-token");
    const acct = await testDb.oAuthAccount.findFirstOrThrow({ where: { provider: "GITHUB", providerUserId: gid } });
    expect(acct.userId).toBe(u.id);
  });

  it("is idempotent for the same user", async () => {
    const u = await makeUser("b");
    const gid = `gh-${run}-2`;
    await linkVerifiedGithub(u.id, identity(gid, `Bob${run}`));
    expect(await linkVerifiedGithub(u.id, identity(gid, `Bob${run}`))).toEqual({ ok: true });
    expect(await testDb.oAuthAccount.count({ where: { providerUserId: gid } })).toBe(1);
  });

  it("denies takeover of a githubUserId owned by another user (cross-org)", async () => {
    const victim = await makeUser("victim");
    const attacker = await makeUser("attacker");
    const gid = `gh-${run}-3`;
    await linkVerifiedGithub(victim.id, identity(gid, `Victim${run}`));

    expect(await linkVerifiedGithub(attacker.id, identity(gid, `Victim${run}`))).toEqual({
      ok: false,
      reason: "identity_taken",
    });
    const v = await testDb.user.findUniqueOrThrow({ where: { id: victim.id } });
    const a = await testDb.user.findUniqueOrThrow({ where: { id: attacker.id } });
    expect(v.githubUserId).toBe(gid);
    expect(a.githubUserId).toBeNull();
    const acct = await testDb.oAuthAccount.findFirstOrThrow({ where: { providerUserId: gid } });
    expect(acct.userId).toBe(victim.id);
  });

  it("denies a login already bound to another user, ignoring case", async () => {
    const victim = await makeUser("v2", { githubUserId: `gh-${run}-4`, githubUsername: `Carol${run}` });
    const attacker = await makeUser("a2");
    const res = await linkVerifiedGithub(attacker.id, identity(`gh-${run}-other`, `carol${run}`));
    expect(res).toEqual({ ok: false, reason: "identity_taken" });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: victim.id } })).githubUserId).toBe(`gh-${run}-4`);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: attacker.id } })).githubUserId).toBeNull();
  });

  it("denies an OAuth account already owned by another user", async () => {
    const owner = await makeUser("o3");
    const other = await makeUser("p3");
    const gid = `gh-${run}-5`;
    await testDb.oAuthAccount.create({
      data: { provider: "GITHUB", providerUserId: gid, userId: owner.id, email: owner.email },
    });
    expect(await linkVerifiedGithub(other.id, identity(gid, `Dave${run}`))).toEqual({
      ok: false,
      reason: "identity_taken",
    });
  });

  it("does not let a user switch to a different GitHub identity", async () => {
    const u = await makeUser("c4", { githubUserId: `gh-${run}-6`, githubUsername: `Erin${run}` });
    expect(await linkVerifiedGithub(u.id, identity(`gh-${run}-7`, `Other${run}`))).toEqual({
      ok: false,
      reason: "account_already_linked",
    });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: u.id } })).githubUserId).toBe(`gh-${run}-6`);
  });

  it("upgrades a legacy manual placeholder to a verified identity", async () => {
    const u = await makeUser("d5", { githubUserId: "manual:frank", githubUsername: "frank" });
    expect(await linkVerifiedGithub(u.id, identity(`gh-${run}-8`, `Frank${run}`))).toEqual({ ok: true });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: u.id } })).githubUserId).toBe(`gh-${run}-8`);
  });

  it("returns ok for concurrent identical links by the same user", async () => {
    const u = await makeUser("race");
    const gid = `gh-${run}-10`;
    const results = await Promise.all([
      linkVerifiedGithub(u.id, identity(gid, `Race${run}`)),
      linkVerifiedGithub(u.id, identity(gid, `Race${run}`)),
      linkVerifiedGithub(u.id, identity(gid, `Race${run}`)),
    ]);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(await testDb.oAuthAccount.count({ where: { providerUserId: gid } })).toBe(1);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: u.id } })).githubUserId).toBe(gid);
  });

  it("denies an unknown user id", async () => {
    expect(await linkVerifiedGithub("missing-user", identity(`gh-${run}-9`, `Ghost${run}`))).toEqual({
      ok: false,
      reason: "account_already_linked",
    });
    expect(await testDb.oAuthAccount.count({ where: { providerUserId: `gh-${run}-9` } })).toBe(0);
  });
});

describe("manual GitHub linking is removed", () => {
  it("no longer exports linkGithubManual or linkGithubDev from server actions", async () => {
    const actions = (await import("../../app/actions")) as Record<string, unknown>;
    expect(actions.linkGithubManual).toBeUndefined();
    expect(actions.linkGithubDev).toBeUndefined();
  });
});
