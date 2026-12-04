import { generateKeyPairSync } from "crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { findInstallationRepo, listInstallationRepos } from "./github-repos";

// Only the GitHub HTTP boundary is faked; JWT signing and the token exchange code run for real.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const savedEnv = { id: process.env.GITHUB_APP_ID, key: process.env.GITHUB_APP_PRIVATE_KEY };
let installation = 0;
const nextInstallation = () => `inst-list-${Date.now()}-${installation++}`; // token cache is per installation id

function githubFake(total: number, opts: { failListing?: boolean; failToken?: boolean } = {}) {
  const pages: number[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/access_tokens")) {
      if (opts.failToken) return new Response("nope", { status: 401 });
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }
    if (url.pathname === "/installation/repositories") {
      if (opts.failListing) return new Response("boom", { status: 502 });
      const page = Number(url.searchParams.get("page"));
      const perPage = Number(url.searchParams.get("per_page"));
      pages.push(page);
      const start = (page - 1) * perPage;
      const repositories = Array.from({ length: Math.max(0, Math.min(perPage, total - start)) }, (_, i) => ({
        full_name: `acme/repo-${start + i}`,
        name: `repo-${start + i}`,
        default_branch: (start + i) % 2 ? "develop" : "main",
        private: true,
      }));
      return Response.json({ total_count: total, repositories });
    }
    return new Response("unexpected", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, pages };
}

beforeAll(() => {
  process.env.GITHUB_APP_ID = "12345";
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => {
  process.env.GITHUB_APP_ID = savedEnv.id;
  process.env.GITHUB_APP_PRIVATE_KEY = savedEnv.key;
  if (savedEnv.id === undefined) delete process.env.GITHUB_APP_ID;
  if (savedEnv.key === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
});

describe("listInstallationRepos", () => {
  it("follows pagination and maps the API fields", async () => {
    const { pages, fetchMock } = githubFake(150);
    const res = await listInstallationRepos(nextInstallation());
    expect(res).toMatchObject({ ok: true, truncated: false });
    if (!res.ok) throw new Error("expected ok");
    expect(pages).toEqual([1, 2]);
    expect(res.repos).toHaveLength(150);
    expect(res.repos[1]).toEqual({ fullName: "acme/repo-1", name: "repo-1", defaultBranch: "develop", private: true });
    const listCall = fetchMock.mock.calls.find(([u]) => String(u).includes("/installation/repositories"));
    expect((listCall?.[1]?.headers as Record<string, string>).Authorization).toBe("Bearer ghs_test");
  });

  it("stops at the cap and reports truncation", async () => {
    const { pages } = githubFake(1000);
    const res = await listInstallationRepos(nextInstallation(), 300);
    if (!res.ok) throw new Error("expected ok");
    expect(pages).toEqual([1, 2, 3]);
    expect(res.repos).toHaveLength(300);
    expect(res.truncated).toBe(true);
  });

  it("returns an empty list for an installation with no repositories", async () => {
    githubFake(0);
    expect(await listInstallationRepos(nextInstallation())).toEqual({ ok: true, repos: [], truncated: false });
  });

  it("reports unavailable when GitHub fails", async () => {
    githubFake(10, { failListing: true });
    expect(await listInstallationRepos(nextInstallation())).toEqual({ ok: false, reason: "unavailable" });
    githubFake(10, { failToken: true });
    expect(await listInstallationRepos(nextInstallation())).toEqual({ ok: false, reason: "unavailable" });
  });

  it("reports not_configured without calling GitHub when the App keys are absent", async () => {
    const { fetchMock } = githubFake(10);
    const key = process.env.GITHUB_APP_PRIVATE_KEY;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    try {
      expect(await listInstallationRepos(nextInstallation())).toEqual({ ok: false, reason: "not_configured" });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      process.env.GITHUB_APP_PRIVATE_KEY = key;
    }
  });
});

describe("findInstallationRepo", () => {
  it("matches owner/name case-insensitively", () => {
    const repos = [{ fullName: "Acme/API", name: "API", defaultBranch: "main", private: false }];
    expect(findInstallationRepo(repos, "acme/api")?.fullName).toBe("Acme/API");
    expect(findInstallationRepo(repos, "acme/other")).toBeUndefined();
  });
});
