import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { INSTALL_STATE_COOKIE, issueInstallState } from "@/lib/domain/github-app-state";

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
let subject: { userId: string; orgId: string } | undefined;
async function login(userId: string) {
  sessionToken = newToken();
  const u = await testDb.user.findUniqueOrThrow({ where: { id: userId } });
  subject = { userId, orgId: u.orgId };
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}
// Default: a flow started by the current session (valid cookie + matching state). Override to attack it.
type CallOpts = { state?: string | null; cookie?: string | null };
function call(qs: string, opts: CallOpts = {}) {
  const started = sessionToken && subject ? issueInstallState({ sessionToken, ...subject }) : undefined;
  const state = opts.state === undefined ? started?.nonce : opts.state;
  const cookie = opts.cookie === undefined ? started?.cookieValue : opts.cookie;
  const url = `http://localhost:3000/api/github/app/callback?${qs}${state ? `&state=${state}` : ""}`;
  return GET(new NextRequest(url, cookie ? { headers: { cookie: `${INSTALL_STATE_COOKIE}=${cookie}` } } : undefined));
}
const loc = (r: Response) => new URL(r.headers.get("location")!);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// Only the GitHub network boundary is mocked. `userInstallations` = installations the code's user can access;
// a bare id is an Organization account, and by default the user is an active admin of it.
type Account = { id: number; login: string; type: "Organization" | "User" };
type MockOpts = {
  badCode?: boolean;
  membership?: { status?: number; role?: string; state?: string };
  me?: { id: number };
  meStatus?: number;
};
function mockGitHub(userInstallations: Array<number | { id: number; account?: Account }>, opts: MockOpts = {}) {
  const installs = userInstallations.map((i) =>
    typeof i === "number" ? { id: i, account: { id: 9000 + i, login: "acme-org", type: "Organization" as const } } : i,
  );
  const fetchMock = vi.fn(async (url: string | URL) => {
    const u = String(url);
    if (u.startsWith("https://github.com/login/oauth/access_token")) {
      return json(opts.badCode ? { error: "bad_verification_code" } : { access_token: "ghu_test" });
    }
    if (u.startsWith("https://api.github.com/user/installations")) return json({ installations: installs });
    if (u.startsWith("https://api.github.com/user/memberships/orgs/")) {
      const m = opts.membership ?? {};
      return json({ role: m.role ?? "admin", state: m.state ?? "active" }, m.status ?? 200);
    }
    if (u === "https://api.github.com/user") return json(opts.me ?? { id: 1 }, opts.meStatus ?? 200);
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
beforeEach(() => {
  sessionToken = undefined;
  subject = undefined;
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

  it("rejects a plain org member (not an admin) who can see the installation", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([222], { membership: { role: "member" } });
    const res = await call("installation_id=222&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
    expect(await testDb.auditLog.count({ where: { orgId: org.id, action: "org.github_app_install_rejected", target: "222" } })).toBe(1);
  });

  it("rejects an admin whose membership is still pending", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([222], { membership: { role: "admin", state: "pending" } });
    const res = await call("installation_id=222&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("rejects a user with no membership in the installation's org (404)", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([222], { membership: { status: 404 } });
    const res = await call("installation_id=222&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("fails closed as unverifiable when the membership lookup is forbidden (App lacks members permission)", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([222], { membership: { status: 403 } });
    const res = await call("installation_id=222&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("app_installation_unverifiable");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("binds a personal-account installation only when the account is the signed-in GitHub user", async () => {
    const mine = await makeUser("OWNER", "mine");
    await login(mine.user.id);
    mockGitHub([{ id: 333, account: { id: 42, login: "octocat", type: "User" } }], { me: { id: 42 } });
    const ok = await call("installation_id=333&code=abc");
    expect(loc(ok).searchParams.get("installed")).toBe("true");
    expect((await testDb.organisation.findUnique({ where: { id: mine.org.id } }))?.githubInstallationId).toBe("333");

    const other = await makeUser("OWNER", "other");
    await login(other.user.id);
    mockGitHub([{ id: 444, account: { id: 77, login: "someone-else", type: "User" } }], { me: { id: 42 } });
    const bad = await call("installation_id=444&code=abc");
    expect(loc(bad).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: other.org.id } }))?.githubInstallationId).toBeNull();
  });

  it("rejects an installation with no account information or an unknown account type", async () => {
    const { org, user } = await makeUser("OWNER");
    await login(user.id);
    mockGitHub([{ id: 555 }]);
    const res = await call("installation_id=555&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBeNull();
  });

  it("rejects an org login that is not a valid GitHub login without calling the membership API", async () => {
    const { user } = await makeUser("OWNER");
    await login(user.id);
    const fetchMock = mockGitHub([{ id: 666, account: { id: 1, login: "../user", type: "Organization" } }]);
    const res = await call("installation_id=666&code=abc");
    expect(loc(res).searchParams.get("error")).toBe("installation_not_authorized");
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/memberships/"))).toBe(false);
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

  describe("install state binding", () => {
    async function setup() {
      const { org, user } = await makeUser("OWNER");
      await login(user.id);
      const fetchMock = mockGitHub([222]);
      return { org, user, fetchMock };
    }
    const expectRejected = async (orgId: string, res: Response, fetchMock: ReturnType<typeof mockGitHub>) => {
      expect(loc(res).searchParams.get("error")).toBe("invalid_install_state");
      expect(fetchMock).not.toHaveBeenCalled();
      expect((await testDb.organisation.findUnique({ where: { id: orgId } }))?.githubInstallationId).toBeNull();
      expect(res.headers.get("set-cookie")).toContain(`${INSTALL_STATE_COOKIE}=;`);
    };

    it("rejects a callback with no state parameter", async () => {
      const { org, fetchMock } = await setup();
      const started = issueInstallState({ sessionToken: sessionToken!, ...subject! });
      const res = await call("installation_id=222&code=abc", { state: null, cookie: started.cookieValue });
      await expectRejected(org.id, res, fetchMock);
    });

    it("rejects a callback with no state cookie (attacker-crafted link)", async () => {
      const { org, fetchMock } = await setup();
      const res = await call("installation_id=222&code=abc", { state: "attacker-nonce", cookie: null });
      await expectRejected(org.id, res, fetchMock);
    });

    it("rejects a state that does not match the cookie", async () => {
      const { org, fetchMock } = await setup();
      const res = await call("installation_id=222&code=abc", { state: newToken() });
      await expectRejected(org.id, res, fetchMock);
    });

    it("rejects state issued to another user", async () => {
      const { org, fetchMock } = await setup();
      const other = await makeUser("OWNER", "other");
      const theirs = issueInstallState({ sessionToken: newToken(), userId: other.user.id, orgId: other.org.id });
      const res = await call("installation_id=222&code=abc", { state: theirs.nonce, cookie: theirs.cookieValue });
      await expectRejected(org.id, res, fetchMock);
    });

    it("rejects state issued for the same user under a different session", async () => {
      const { org, user, fetchMock } = await setup();
      const old = issueInstallState({ sessionToken: newToken(), userId: user.id, orgId: org.id });
      const res = await call("installation_id=222&code=abc", { state: old.nonce, cookie: old.cookieValue });
      await expectRejected(org.id, res, fetchMock);
    });

    it("rejects an expired state", async () => {
      const { org, fetchMock } = await setup();
      const old = issueInstallState({ sessionToken: sessionToken!, ...subject! }, Date.now() - 11 * 60_000);
      const res = await call("installation_id=222&code=abc", { state: old.nonce, cookie: old.cookieValue });
      await expectRejected(org.id, res, fetchMock);
    });

    it("rejects a tampered cookie expiry", async () => {
      const { org, fetchMock } = await setup();
      const old = issueInstallState({ sessionToken: sessionToken!, ...subject! }, Date.now() - 11 * 60_000);
      const [, nonce, mac] = old.cookieValue.split(".");
      const forged = `${Math.floor(Date.now() / 1000) + 600}.${nonce}.${mac}`;
      const res = await call("installation_id=222&code=abc", { state: nonce, cookie: forged });
      await expectRejected(org.id, res, fetchMock);
    });

    it("accepts a valid state and clears the cookie", async () => {
      const { org } = await setup();
      const res = await call("installation_id=222&code=abc");
      expect(loc(res).searchParams.get("installed")).toBe("true");
      expect(res.headers.get("set-cookie")).toContain(`${INSTALL_STATE_COOKIE}=;`);
      expect((await testDb.organisation.findUnique({ where: { id: org.id } }))?.githubInstallationId).toBe("222");
    });
  });
});
