import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { isOrgGithubConnected } from "./github-connected";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];

beforeAll(() => {
  process.env.ENCRYPTION_KEY ??= "a".repeat(64);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

async function makeOrg(tag: string, data: { githubInstallationId?: string; githubTokenEnc?: string } = {}) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `ghc-${run}-${tag}`, ...data } });
  orgIds.push(org.id);
  return org;
}

describe("isOrgGithubConnected", () => {
  it("is false for an org without its own credentials even when the server GITHUB_TOKEN is set", async () => {
    vi.stubEnv("GITHUB_TOKEN", "ghp_server_token");
    const org = await makeOrg("none");
    expect(await isOrgGithubConnected(org.id)).toBe(false);
  });

  it("is true with a GitHub App installation", async () => {
    const org = await makeOrg("app", { githubInstallationId: `inst-${run}` });
    expect(await isOrgGithubConnected(org.id)).toBe(true);
  });

  it("is true with the org's own saved PAT", async () => {
    const org = await makeOrg("pat", { githubTokenEnc: encrypt("ghp_org_pat") });
    expect(await isOrgGithubConnected(org.id)).toBe(true);
  });

  it("does not count another org's credentials (cross-org)", async () => {
    await makeOrg("other", { githubInstallationId: `inst2-${run}`, githubTokenEnc: encrypt("ghp_other") });
    const mine = await makeOrg("mine");
    expect(await isOrgGithubConnected(mine.id)).toBe(false);
  });

  it("reflects disconnecting: false again once the credentials are cleared", async () => {
    const org = await makeOrg("clear", { githubInstallationId: `inst3-${run}` });
    expect(await isOrgGithubConnected(org.id)).toBe(true);
    await testDb.organisation.update({ where: { id: org.id }, data: { githubInstallationId: null } });
    expect(await isOrgGithubConnected(org.id)).toBe(false);
  });

  it("is false for an unknown org id", async () => {
    expect(await isOrgGithubConnected(`missing-${run}`)).toBe(false);
  });
});