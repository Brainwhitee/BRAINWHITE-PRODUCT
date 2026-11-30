import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { GET } from "./route";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function makeUser(role: string, tag = "a") {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `ghcb-${tag}-${s}` } });
  created.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `${tag}-${role}-${s}@example.com`, role } });
  return { org, user };
}
async function login(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}
const call = (qs: string) => GET(new NextRequest(`http://localhost:3000/api/github/app/callback?${qs}`));
const loc = (r: Response) => new URL(r.headers.get("location")!);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// Only the GitHub network boundary is mocked. `userInstallations` = installations the code's user can access.
function mockGitHub(userInstallations: number[], opts: { badCode?: boolean } = {}) {
  const fetchMock = vi.fn(async (url: string | URL) => {
    const u = String(url);
    if (u.startsWith("https://github.com/login/oauth/access_token")) {
      return json(opts.badCode ? { error: "bad_verification_code" } : { access_token: "ghu_test" });
    }
    if (u.startsWith("https://api.github.com/user/installations")) {
      return json({ installations: userInstallations.map((id) => ({ id })) });
    }
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  sessionToken = undefined;
  process.env.GITHUB_APP_CLIENT_ID = "app-client";
  process.env.GITHUB_APP_CLIENT_SECRET = "app-secret";
  delete process.env.GITHUB_APP_ID;
  delete process.env.GITHUB_APP_PRIVATE_KEY;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.GITHUB_APP_CLIENT_ID;
  delete process.env.GITHUB_APP_CLIENT_SECRET;
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("GET /api/github/app/callback", () => {
  it("binds an installation the signed-in GitHub user owns, and audits it", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([111, 222]);
    const res = await call("installation_id=222&code=abc&setup_action=install");
    expect(loc(res).pathname).toBe("/projects");
    expect(loc(res).searchParams.get("installed")).toBe("true");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBe("222");
    expect(await testDb.auditLog.count({ where: { orgId: org.id, action: "org.github_app_installed", target: "222" } })).toBe(1);
  });

  it("rejects a forged installation_id the GitHub user cannot access", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([111]);
    const res = await call("installation_id=999&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
    expect(await testDb.auditLog.count({ where: { orgId: org.id, action: "org.github_app_install_rejected" } })).toBe(1);
  });

  it("rejects an invalid or reused OAuth code", async () => {
    const { org, user } = await makeUser("MANAGER");
    await login(user.id);
    mockGitHub([111], { badCode: true });
    const res = await call("installation_id=111&code=stale");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("rejects a request without a code and never calls GitHub", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    const fetchMock = mockGitHub([111]);
    const res = await call("installation_id=111");
    expect(loc(res).searchParams.get("error")).toBe("missing_installation_id");
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("rejects a non-numeric installation_id", async () => {
    const { user } = await makeUser("OWNER");
    await login(user.id);
    const fetchMock = mockGitHub([111]);
    const res = await call("installation_id=1/../../x&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("missing_installation_id");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when the GitHub App client credentials are not configured", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    delete process.env.GITHUB_APP_CLIENT_ID;
    mockGitHub([111]);
    const res = await call("installation_id=111&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("app_installation_unverifiable");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("redirects unauthenticated callers to login without touching GitHub or the DB", async () => {
    const fetchMock = mockGitHub([111]);
    const res = await call("installation_id=111&code=abc");
    expect(loc(res).pathname).toBe("/login");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["MENTOR", "CANDIDATE"])("forbids the %s role", async (role) => {
    const { org, user } = await makeUser(role);
    await login(user.id);
    const fetchMock = mockGitHub([111]);
    const res = await call("installation_id=111&code=abc");
    expect(loc(res).pathname).toBe("/login");
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("does not let a second org claim an installation already bound to another org", async () => {
    const a = await makeUser("OWNER", "a");
    const b = await makeUser("OWNER", "b");
    await testDb.organisation.update({ where: { id: a.org.id }, data: { githubInstallationId: "555" } });
    await login(b.user.id);
    mockGitHub([555]);
    const res = await call("installation_id=555&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: b.org.id } }))?.githubInstallationId).toBeNull();
    expect((await testDb.organisation.findUnique({ where: { id: a.org.id } }))?.githubInstallationId).toBe("555");
  });

  it("only ever writes to the caller's own org", async () => {
    const a = await makeUser("OWNER", "a");
    const b = await makeUser("OWNER", "b");
    await login(a.user.id);
    mockGitHub([777]);
    await call("installation_id=777&code=abc");
    expect((await testDb.organisation.findUnique({ where: { id: a.org.id } }))?.githubInstallationId).toBe("777");
    expect((await testDb.organisation.findUnique({ where: { id: b.org.id } }))?.githubInstallationId).toBeNull();
  });
});
