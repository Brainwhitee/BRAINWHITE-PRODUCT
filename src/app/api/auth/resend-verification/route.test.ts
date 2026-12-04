import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { POST } from "./route";

const createdOrgs: string[] = [];
const limitKeys: string[] = [];
let ip = "";
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function login() {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `resend-${s}` } });
  createdOrgs.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: "New", email: `resend-${s}@example.com`, role: "CANDIDATE" } });
  limitKeys.push(`verify-resend:user:${user.id}`);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

const call = () =>
  POST(new NextRequest("http://localhost/api/auth/resend-verification", { method: "POST", headers: { "x-real-ip": ip } }));

beforeEach(() => {
  sessionToken = undefined;
  ip = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
  limitKeys.push(`verify-resend:ip:${ip}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.loginAttempt.deleteMany({ where: { key: { in: limitKeys.splice(0) } } });
  if (createdOrgs.length) await testDb.organisation.deleteMany({ where: { id: { in: createdOrgs.splice(0) } } });
});

describe("POST /api/auth/resend-verification", () => {
  it("returns 401 without a session", async () => {
    expect((await call()).status).toBe(401);
  });

  it("counts the request per user and per IP, and reports the not-configured state", async () => {
    const user = await login();
    const res = await call();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Email is not configured for this workspace. Ask your administrator." });
    const userRow = await testDb.loginAttempt.findUnique({ where: { key: `verify-resend:user:${user.id}` } });
    const ipRow = await testDb.loginAttempt.findUnique({ where: { key: `verify-resend:ip:${ip}` } });
    expect(userRow?.failures).toBe(1);
    expect(ipRow?.failures).toBe(1);
  });

  it("returns 429 once the per-user budget is used", async () => {
    vi.stubEnv("RESEND_API_KEY", "test_fake_key");
    const user = await login();
    await testDb.loginAttempt.create({ data: { key: `verify-resend:user:${user.id}`, failures: 3, windowStartedAt: new Date() } });
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
  });

  it("returns 429 once the per-IP budget is used, before checking the session", async () => {
    await testDb.loginAttempt.create({ data: { key: `verify-resend:ip:${ip}`, failures: 10, windowStartedAt: new Date() } });
    expect((await call()).status).toBe(429);
  });
});
