import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { testDb } from "../../../tests/setup";
import { encrypt } from "../crypto";
import { loadSource } from "../analyser/source";
import { getOrgGithubToken } from "./github-app";

const KEY = "c3".repeat(32);
const SERVER_TOKEN = "ghp_server_must_never_be_used";
const orgIds: string[] = [];

async function makeOrg(data: { githubTokenEnc?: string | null; githubInstallationId?: string | null } = {}) {
  const id = randomUUID();
  const org = await testDb.organisation.create({ data: { name: `Org ${id}`, slug: `gha-${id}`, ...data } });
  orgIds.push(org.id);
  return org;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("getOrgGithubToken never falls back to the server token", () => {
  it("returns the org's own decrypted PAT", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    const org = await makeOrg({ githubTokenEnc: encrypt("ghp_org_pat") });
    expect(await getOrgGithubToken(org.id)).toBe("ghp_org_pat");
  });

  it("returns null when the org has no credentials, even if GITHUB_TOKEN is set", async () => {
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    const org = await makeOrg();
    expect(await getOrgGithubToken(org.id)).toBeNull();
  });

  it("returns null when the stored PAT cannot be decrypted (key rotated)", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    const org = await makeOrg({ githubTokenEnc: encrypt("ghp_org_pat") });
    vi.stubEnv("ENCRYPTION_KEY", "d4".repeat(32));
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await getOrgGithubToken(org.id)).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("returns null for an unknown org, even if GITHUB_TOKEN is set", async () => {
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    expect(await getOrgGithubToken(randomUUID())).toBeNull();
  });

  it("does not hand one org's PAT to another org", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    await makeOrg({ githubTokenEnc: encrypt("ghp_org_a") });
    const b = await makeOrg();
    expect(await getOrgGithubToken(b.id)).toBeNull();
  });

  it("falls through to the org PAT, not the server token, when the App token is unavailable", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    vi.stubEnv("GITHUB_APP_ID", "");
    vi.stubEnv("GITHUB_APP_PRIVATE_KEY", "");
    const org = await makeOrg({ githubInstallationId: "999", githubTokenEnc: encrypt("ghp_org_pat") });
    expect(await getOrgGithubToken(org.id)).toBe("ghp_org_pat");
  });
});

describe("loadSource without a token", () => {
  it("sends no Authorization header (does not pick up GITHUB_TOKEN) and explains how to connect", async () => {
    vi.stubEnv("GITHUB_TOKEN", SERVER_TOKEN);
    const seen: Array<Record<string, string>> = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response("not found", { status: 404 });
    });
    await expect(loadSource("github", "acme/private", "main", null)).rejects.toThrow(/No GitHub access is connected/);
    // Both the size preflight and the tarball request must stay unauthenticated.
    expect(seen).toHaveLength(2);
    expect(seen.every((headers) => headers.Authorization === undefined)).toBe(true);
  });

  it("sends the supplied tenant token", async () => {
    const seen: Array<Record<string, string>> = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response("not found", { status: 404 });
    });
    await expect(loadSource("github", "acme/private", "main", "ghp_org_pat")).rejects.toThrow(/GitHub download failed \(404\)/);
    expect(seen[0].Authorization).toBe("Bearer ghp_org_pat");
  });
});
