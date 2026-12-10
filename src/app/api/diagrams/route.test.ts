import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
const ai = vi.hoisted(() => ({ callAi: vi.fn(), isAiConfigured: vi.fn() }));
vi.mock("@/lib/ai", () => ai);

import { POST } from "./route";

const createdOrgs: string[] = [];
const limitKeys: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function login(role = "CANDIDATE") {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `diag-${s}` } });
  createdOrgs.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `diag-${role}-${s}@example.com`, role } });
  limitKeys.push(`diagrams:user:${user.id}`);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return { org, user };
}

const call = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/diagrams", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

beforeEach(() => {
  sessionToken = undefined;
  ai.callAi.mockReset();
  ai.isAiConfigured.mockReset();
  ai.isAiConfigured.mockReturnValue(true);
  ai.callAi.mockResolvedValue({
    text: JSON.stringify({ title: "Login flow", code: "graph TD; A-->B", description: "How login works" }),
    providerUsed: "gemini",
  });
});

afterEach(async () => {
  await testDb.loginAttempt.deleteMany({ where: { key: { in: limitKeys.splice(0) } } });
  if (createdOrgs.length) await testDb.organisation.deleteMany({ where: { id: { in: createdOrgs.splice(0) } } });
});

describe("POST /api/diagrams", () => {
  it.each(["CANDIDATE", "MENTOR", "OWNER"])("generates a diagram for an active %s, scoped to the session org", async (role) => {
    const { org, user } = await login(role);
    const res = await call({ description: "Login flow", type: "sequence", orgId: "other-org", userId: "other-user" });
    expect(res.status).toBe(200);
    const { diagram } = await res.json();
    expect(diagram).toMatchObject({ title: "Login flow", type: "sequence", code: "graph TD; A-->B", orgId: org.id, userId: user.id });
    const row = await testDb.loginAttempt.findUnique({ where: { key: `diagrams:user:${user.id}` } });
    expect(row?.failures).toBe(1);
  });

  it("returns 401 without a session and does not call the AI", async () => {
    const res = await call({ description: "Login flow" });
    expect(res.status).toBe(401);
    expect(ai.callAi).not.toHaveBeenCalled();
  });

  it("returns 401 for a deactivated user", async () => {
    const { user } = await login();
    await testDb.user.update({ where: { id: user.id }, data: { status: "DEACTIVATED" } });
    expect((await call({ description: "Login flow" })).status).toBe(401);
  });

  it.each([
    ["missing description", {}],
    ["blank description", { description: "   " }],
    ["description too long", { description: "x".repeat(2001) }],
    ["unknown type", { description: "Login flow", type: "mindmap" }],
    ["malformed JSON", "{oops"],
  ])("rejects %s with 400", async (_label, body) => {
    await login();
    const res = await call(body);
    expect(res.status).toBe(400);
    expect(ai.callAi).not.toHaveBeenCalled();
  });

  it("returns 429 once the per-user hourly budget is used", async () => {
    const { user } = await login();
    await testDb.loginAttempt.create({ data: { key: `diagrams:user:${user.id}`, failures: 20, windowStartedAt: new Date() } });
    const res = await call({ description: "Login flow" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(ai.callAi).not.toHaveBeenCalled();
  });

  it("returns a generic 503 when no AI provider is configured", async () => {
    await login();
    ai.isAiConfigured.mockReturnValue(false);
    const res = await call({ description: "Login flow" });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toMatch(/api_key|gemini|groq/i);
  });

  it("hides provider and error details when generation fails", async () => {
    await login();
    ai.callAi.mockRejectedValue(new Error("GEMINI_API_KEY invalid"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call({ description: "Login flow" });
    errSpy.mockRestore();
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toMatch(/api_key|gemini|groq/i);
  });
});
