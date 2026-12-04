import { generateKeyPairSync } from "crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
// The sync itself is out of scope here (it downloads from GitHub); only assert it was triggered.
const syncRepository = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/analyser/pipeline", () => ({ syncRepository }));

import { addRepository } from "./actions";

// GitHub HTTP boundary: each installation gets its own token, and the listing answers per token.
const listings = new Map<string, { full_name: string; name: string; default_branch: string; private: boolean }[]>();
const repo = (fullName: string) => ({ full_name: fullName, name: fullName.split("/")[1], default_branch: "main", private: true });
const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const tokenMatch = url.pathname.match(/^\/app\/installations\/([^/]+)\/access_tokens$/);
  if (tokenMatch) return Response.json({ token: `tok-${tokenMatch[1]}`, expires_at: new Date(Date.now() + 3600_000).toISOString() });
  if (url.pathname === "/installation/repositories") {
    const auth = (init?.headers as Record<string, string>).Authorization.replace("Bearer tok-", "");
    const repositories = listings.get(auth) ?? [];
    return Response.json({ total_count: repositories.length, repositories });
  }
  return new Response("unexpected", { status: 404 });
});

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const savedEnv = { id: process.env.GITHUB_APP_ID, key: process.env.GITHUB_APP_PRIVATE_KEY };
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const orgs: string[] = [];

async function makeOrg(role: string, installedRepos?: string[]) {
  const s = stamp();
  const installationId = installedRepos ? `inst-${s}` : null;
  if (installationId) listings.set(installationId, installedRepos!.map(repo));
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `addrepo-${s}`, githubInstallationId: installationId } });
  orgs.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.com`, role } });
  const token = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
  return { org, user, token };
}
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ projectName: "Core", source: "github", branch: "main", ...fields })) fd.set(k, v);
  return fd;
};
const reposOf = (orgId: string) => testDb.repository.findMany({ where: { orgId } });

beforeAll(() => {
  process.env.GITHUB_APP_ID = "12345";
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
});
beforeEach(() => {
  sessionToken = undefined;
  syncRepository.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  if (orgs.length) await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
});
afterAll(() => {
  process.env.GITHUB_APP_ID = savedEnv.id;
  process.env.GITHUB_APP_PRIVATE_KEY = savedEnv.key;
  if (savedEnv.id === undefined) delete process.env.GITHUB_APP_ID;
  if (savedEnv.key === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
});

describe("addRepository with a GitHub App installation", () => {
  it("connects a repo from the installation and persists the canonical name", async () => {
    const { org, token } = await makeOrg("OWNER", ["Acme/API", "acme/web"]);
    sessionToken = token;
    await expect(addRepository(undefined, form({ location: "acme/api", branch: "develop", projectName: "API" }))).rejects.toThrow(
      /NEXT_REDIRECT:\/projects\/repos\//,
    );
    const rows = await reposOf(org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "github", location: "Acme/API", branch: "develop", name: "API" });
    expect(await testDb.project.findFirst({ where: { orgId: org.id, name: "API" } })).not.toBeNull();
    expect(syncRepository).toHaveBeenCalledWith(rows[0].id);
  });

  it("rejects a repo that is not in the installation", async () => {
    const { org, token } = await makeOrg("MANAGER", ["acme/api"]);
    sessionToken = token;
    const res = await addRepository(undefined, form({ location: "facebook/react" }));
    expect(res?.error).toMatch(/not part of your GitHub App installation/);
    expect(await reposOf(org.id)).toHaveLength(0);
    expect(syncRepository).not.toHaveBeenCalled();
  });

  it("rejects a repo that belongs to another org's installation", async () => {
    const a = await makeOrg("OWNER", ["acme/a"]);
    const b = await makeOrg("OWNER", ["other/b"]);
    sessionToken = a.token;
    const res = await addRepository(undefined, form({ location: "other/b" }));
    expect(res?.error).toMatch(/not part of your GitHub App installation/);
    expect(await reposOf(a.org.id)).toHaveLength(0);
    expect(await reposOf(b.org.id)).toHaveLength(0);
  });

  it("rejects malformed owner/name before calling GitHub", async () => {
    const { org, token } = await makeOrg("OWNER", ["acme/api"]);
    sessionToken = token;
    const res = await addRepository(undefined, form({ location: "acme/api/../../x" }));
    expect(res?.error).toMatch(/owner\/name/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await reposOf(org.id)).toHaveLength(0);
  });
});

describe("addRepository access control", () => {
  it("redirects an unauthenticated request to login without writing", async () => {
    const { org } = await makeOrg("OWNER", ["acme/api"]);
    await expect(addRepository(undefined, form({ location: "acme/api" }))).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(await reposOf(org.id)).toHaveLength(0);
  });

  it("refuses a mentor (codebase:manage required)", async () => {
    const { org, token } = await makeOrg("MENTOR", ["acme/api"]);
    sessionToken = token;
    await expect(addRepository(undefined, form({ location: "acme/api" }))).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(await reposOf(org.id)).toHaveLength(0);
  });
});

describe("addRepository without an installation", () => {
  it("keeps the manual owner/name path and does not call GitHub", async () => {
    const { org, token } = await makeOrg("OWNER");
    sessionToken = token;
    await expect(addRepository(undefined, form({ location: "facebook/react" }))).rejects.toThrow(/NEXT_REDIRECT:\/projects\/repos\//);
    expect((await reposOf(org.id))[0]).toMatchObject({ location: "facebook/react", name: "react" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
