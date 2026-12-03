import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "../../../../../../tests/setup";
import { encrypt, newToken, sha256 } from "@/lib/crypto";

// next/headers is a framework boundary: the session cookie jar is simulated, the DB is real.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) as string } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

import { GET } from "./route";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
const realFetch = globalThis.fetch;

async function makeUser(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `ghcb-${run}-${tag}` } });
  orgIds.push(org.id);
  return testDb.user.create({
    data: { orgId: org.id, name: tag, email: `${tag}-${run}@example.test`, role: "CANDIDATE" },
  });
}

async function signIn(userId: string) {
  const token = newToken();
  await testDb.session.create({
    data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) },
  });
  jar.set("pd_session", token);
}

function linkState(userId: string | null, createdAt = Date.now()) {
  return encrypt(
    JSON.stringify({ nonce: newToken(), mode: "link", userId, redirectUri: null, authRedirect: null, createdAt }),
  );
}

// Requests come from fixed test IPs whose rate-limit buckets are cleared around every test.
const TEST_IP = "198.51.100.77";
const RATE_IP = "198.51.100.78";
const ipKeys = [TEST_IP, RATE_IP].map((ip) => `oauth:github:ip:${ip}`);

function callback(state: string, cookies: Record<string, string>, ip = TEST_IP) {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new NextRequest(`http://localhost:3000/api/auth/github/callback?code=abc&state=${state}`, {
    headers: cookie ? { cookie, "x-real-ip": ip } : { "x-real-ip": ip },
  });
}

const githubUser = (id: string, login: string) => ({ id: Number(id), login, name: login, email: null });

beforeEach(async () => {
  jar.clear();
  await testDb.loginAttempt.deleteMany({ where: { key: { in: ipKeys } } });
  process.env.GITHUB_CLIENT_ID = "test-client";
  process.env.GITHUB_CLIENT_SECRET = "test-secret";
  // Mock only GitHub's network endpoints.
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("login/oauth/access_token")) return Response.json({ access_token: "gho_test" });
    if (url === "https://api.github.com/user") return Response.json(githubUser(`${900000 + Number(run.length)}`, `ghuser${run}`));
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  await testDb.loginAttempt.deleteMany({ where: { key: { in: ipKeys } } });
  await testDb.oAuthAccount.deleteMany({ where: { user: { orgId: { in: orgIds } } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

const location = (res: Response) => new URL(res.headers.get("location") as string);

describe("GET /api/auth/github/callback logging", () => {
  it("does not log the token exchange response body or the /user body", async () => {
    const me = await makeUser("logtok");
    await signIn(me.id);
    const state = linkState(me.id);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      globalThis.fetch = vi.fn(async () =>
        Response.json({ error: "bad_verification_code", error_description: "SECRET_DESC", refresh_token: "SECRET_RT" }),
      ) as typeof fetch;
      const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
      expect(location(res).searchParams.get("error")).toBe("github_token_failed");

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("login/oauth/access_token")) return Response.json({ access_token: "gho_SECRET" });
        return new Response("SECRET_PROFILE_BODY", { status: 500 });
      }) as typeof fetch;
      const res2 = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
      expect(location(res2).searchParams.get("error")).toBe("github_token_failed");

      const logged = JSON.stringify([...errSpy.mock.calls, ...warnSpy.mock.calls]);
      expect(logged).toContain("bad_verification_code");
      expect(logged).not.toMatch(/SECRET|gho_/);
    } finally {
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});

describe("GET /api/auth/github/callback (link mode)", () => {
  it("links the GitHub identity when state matches the cookie and the session user", async () => {
    const me = await makeUser("ok");
    await signIn(me.id);
    const state = linkState(me.id);
    const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
    expect(location(res).pathname).toBe("/learn");
    const row = await testDb.user.findUniqueOrThrow({ where: { id: me.id } });
    expect(row.githubUserId).not.toBeNull();
    expect(row.githubUsername).toBe(`ghuser${run}`);
    expect(await testDb.oAuthAccount.count({ where: { userId: me.id, provider: "GITHUB" } })).toBe(1);
  });

  it("rejects when the gh_state cookie is missing, even with a valid fresh payload", async () => {
    const me = await makeUser("nocookie");
    await signIn(me.id);
    const state = linkState(me.id);
    const res = await GET(callback(state, { gh_mode: "link" }));
    expect(location(res).pathname).toBe("/connect-github");
    expect(location(res).searchParams.get("error")).toBe("github_state_invalid");
    expect((await testDb.user.findUniqueOrThrow({ where: { id: me.id } })).githubUserId).toBeNull();
  });

  it("rejects when the gh_state cookie differs from the state parameter", async () => {
    const me = await makeUser("mismatch");
    await signIn(me.id);
    const res = await GET(callback(linkState(me.id), { gh_state: linkState(me.id), gh_mode: "link" }));
    expect(location(res).searchParams.get("error")).toBe("github_state_invalid");
    expect((await testDb.user.findUniqueOrThrow({ where: { id: me.id } })).githubUserId).toBeNull();
    expect(await testDb.oAuthAccount.count({ where: { userId: me.id } })).toBe(0);
  });

  it("rejects when the state was started by a different user than the current session", async () => {
    const victim = await makeUser("victim");
    const attacker = await makeUser("attacker");
    await signIn(victim.id);
    const state = linkState(attacker.id);
    const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
    expect(location(res).searchParams.get("error")).toBe("github_state_invalid");
    for (const u of [victim, attacker]) {
      expect((await testDb.user.findUniqueOrThrow({ where: { id: u.id } })).githubUserId).toBeNull();
    }
  });

  it("does not restore a session from state when the browser has no session", async () => {
    const owner = await makeUser("nosession");
    const state = linkState(owner.id);
    const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
    expect(location(res).searchParams.get("error")).toBe("unauthorized");
    expect(jar.has("pd_session")).toBe(false);
    expect(await testDb.session.count({ where: { userId: owner.id } })).toBe(0);
    expect((await testDb.user.findUniqueOrThrow({ where: { id: owner.id } })).githubUserId).toBeNull();
  });

  it("rejects an expired state", async () => {
    const me = await makeUser("expired");
    await signIn(me.id);
    const state = linkState(me.id, Date.now() - 16 * 60 * 1000);
    const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
    expect(location(res).searchParams.get("error")).toBe("github_state_invalid");
    expect((await testDb.user.findUniqueOrThrow({ where: { id: me.id } })).githubUserId).toBeNull();
  });

  it("rejects a link state without a user id", async () => {
    const me = await makeUser("anon");
    await signIn(me.id);
    const state = linkState(null);
    const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
    expect(location(res).searchParams.get("error")).toBe("github_state_invalid");
  });

  it("never puts provider error text in the redirect URL", async () => {
    const me = await makeUser("errcode");
    await signIn(me.id);
    globalThis.fetch = vi.fn(async () =>
      Response.json({ error: "bad_verification_code", error_description: "secret detail" }),
    ) as typeof fetch;
    const state = linkState(me.id);
    const res = await GET(callback(state, { gh_state: state, gh_mode: "link" }));
    const url = location(res);
    expect(url.searchParams.get("error")).toBe("github_token_failed");
    expect(url.searchParams.has("error_description")).toBe(false);
  });
});

describe("GET /api/auth/github/callback (login mode)", () => {
  it("requires the gh_state cookie to match the state", async () => {
    const state = encrypt(JSON.stringify({ nonce: newToken(), mode: "login", createdAt: Date.now() }));
    const res = await GET(callback(state, {}));
    expect(location(res).pathname).toBe("/login");
    expect(location(res).searchParams.get("error")).toBe("github_state_invalid");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("GET /api/auth/github/callback (rate limit)", () => {
  it("redirects with github_rate_limited once one IP exceeds the callback budget", async () => {
    const state = encrypt(JSON.stringify({ nonce: newToken(), mode: "login", createdAt: Date.now() }));
    const responses = await Promise.all(
      Array.from({ length: 25 }, () => GET(callback(state, {}, RATE_IP))),
    );
    const errors = responses.map((r) => location(r).searchParams.get("error"));
    expect(errors.filter((e) => e === "github_state_invalid")).toHaveLength(20);
    expect(errors.filter((e) => e === "github_rate_limited")).toHaveLength(5);
    for (const r of responses) expect(location(r).pathname).toBe("/login");

    // Another IP is unaffected.
    const other = await GET(callback(state, {}));
    expect(location(other).searchParams.get("error")).toBe("github_state_invalid");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
