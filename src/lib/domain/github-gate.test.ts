import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { testDb } from "../../../tests/setup";
import { mustLinkGithubFirst, candidateLandingPath } from "./github-gate";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];

async function makeUser(tag: string, role: "CANDIDATE" | "MANAGER", githubUserId: string | null) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `gate-${run}-${tag}` } });
  orgIds.push(org.id);
  const row = await testDb.user.create({
    data: { orgId: org.id, name: tag, email: `${tag}-${run}@example.test`, role, githubUserId },
  });
  return testDb.user.findUniqueOrThrow({ where: { id: row.id } });
}

beforeEach(() => {
  vi.stubEnv("GITHUB_CLIENT_ID", "");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("mustLinkGithubFirst", () => {
  it("lets an unlinked candidate proceed when GitHub sign-in is not configured", async () => {
    const u = await makeUser("a", "CANDIDATE", null);
    expect(mustLinkGithubFirst(u)).toBe(false);
  });

  it("treats a client id without a secret as not configured", async () => {
    vi.stubEnv("GITHUB_CLIENT_ID", "id-only");
    const u = await makeUser("b", "CANDIDATE", null);
    expect(mustLinkGithubFirst(u)).toBe(false);
  });

  it("still requires linking for an unlinked candidate when GitHub sign-in is configured", async () => {
    vi.stubEnv("GITHUB_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "secret");
    const u = await makeUser("c", "CANDIDATE", null);
    expect(mustLinkGithubFirst(u)).toBe(true);
  });

  it("does not require linking once the candidate is linked", async () => {
    vi.stubEnv("GITHUB_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "secret");
    const u = await makeUser("d", "CANDIDATE", `gh-${run}`);
    expect(mustLinkGithubFirst(u)).toBe(false);
  });

  it("never gates staff roles", async () => {
    vi.stubEnv("GITHUB_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "secret");
    const u = await makeUser("e", "MANAGER", null);
    expect(mustLinkGithubFirst(u)).toBe(false);
  });
});

describe("candidateLandingPath", () => {
  it("lands on /learn without GitHub sign-in and on /connect-github with it", () => {
    expect(candidateLandingPath()).toBe("/learn");
    vi.stubEnv("GITHUB_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "secret");
    expect(candidateLandingPath()).toBe("/connect-github");
  });
});
