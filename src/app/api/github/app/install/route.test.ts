import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { INSTALL_STATE_COOKIE, verifyInstallState } from "@/lib/domain/github-app-state";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { GET } from "./route";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function makeUser(role: string) {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `ghin-${s}` } });
  created.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.com`, role } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return { org, user };
}
const start = () => GET(new NextRequest("http://localhost:3000/api/github/app/install"));

beforeEach(() => {
  sessionToken = undefined;
  process.env.GITHUB_APP_SLUG = "bw-test";
});
afterEach(async () => {
  delete process.env.GITHUB_APP_SLUG;
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("GET /api/github/app/install", () => {
  it("sets a bound httpOnly lax cookie and redirects to GitHub with the matching state", async () => {
    const { org, user } = await makeUser("OWNER");
    const res = await start();
    const to = new URL(res.headers.get("location")!);
    expect(to.origin + to.pathname).toBe("https://github.com/apps/bw-test/installations/new");
    const state = to.searchParams.get("state")!;
    const cookie = res.cookies.get(INSTALL_STATE_COOKIE)!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("lax");
    expect(cookie.path).toBe("/api/github/app");
    expect(verifyInstallState({ sessionToken: sessionToken!, userId: user.id, orgId: org.id }, cookie.value, state)).toBe(true);
    expect(verifyInstallState({ sessionToken: newToken(), userId: user.id, orgId: org.id }, cookie.value, state)).toBe(false);
  });

  it("redirects unauthenticated callers to login without setting a cookie", async () => {
    const res = await start();
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(res.cookies.get(INSTALL_STATE_COOKIE)).toBeUndefined();
  });

  it.each(["MENTOR", "CANDIDATE"])("forbids the %s role", async (role) => {
    await makeUser(role);
    const res = await start();
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(res.cookies.get(INSTALL_STATE_COOKIE)).toBeUndefined();
  });
});
