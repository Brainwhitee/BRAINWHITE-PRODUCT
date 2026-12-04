import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { testDb } from "../../tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { logServerError } from "./safe-error";

let sessionToken: string | undefined;
let clientIp = "203.0.113.1";
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined),
    set: () => undefined,
    delete: () => undefined,
  }),
  headers: async () => new Headers({ "x-forwarded-for": clientIp }),
}));

import { POST as login } from "@/app/api/auth/login/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";
import { POST as slidesCreate } from "@/app/api/slides/route";
import { GET as slidesGetOne, PATCH as slidesPatch } from "@/app/api/slides/[id]/route";
import { POST as diagrams } from "@/app/api/diagrams/route";

const orgIds: string[] = [];
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  sessionToken = undefined;
  clientIp = `198.51.100.${Math.floor(Math.random() * 250) + 1}-${randomUUID()}`;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  errorSpy.mockRestore();
  if (orgIds.length) await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

const SECRET_MARKERS = /Unexpected|JSON|SyntaxError|prisma|postgres|SELECT|token|secret|stack/i;
const malformed = (url: string, method = "POST") =>
  new NextRequest(`http://localhost${url}`, { method, headers: { "content-type": "application/json" }, body: "{not json" });

async function loggedInUser() {
  const id = randomUUID();
  const org = await testDb.organisation.create({ data: { name: `Org ${id}`, slug: `se-${id}` } });
  orgIds.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: "Mgr", email: `se-${id}@example.com`, role: "MANAGER" } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

async function expectGeneric(res: Response, message: string) {
  expect(res.status).toBe(500);
  const body = (await res.json()) as { error: string };
  expect(body.error).toBe(message);
  expect(body.error).not.toMatch(SECRET_MARKERS);
  const logged = errorSpy.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
  expect(logged).not.toContain("{not json");
}

describe("logServerError", () => {
  it("logs only the error class and code, never the message or stack", () => {
    const err = Object.assign(new Error("Invalid `prisma.user.findUnique()` for victim@example.com token=abc"), { code: "P2002" });
    logServerError("test", err);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = String(errorSpy.mock.calls[0][0]);
    expect(line).toBe("[test] Error code=P2002");
    expect(line).not.toContain("victim@example.com");
    expect(errorSpy.mock.calls[0]).toHaveLength(1);
  });

  it("handles non-Error values", () => {
    logServerError("test", "boom password=hunter2");
    expect(String(errorSpy.mock.calls[0][0])).toBe("[test] string");
  });
});

describe("API routes return generic messages on unexpected errors", () => {
  it.each([
    ["login", () => login(malformed("/api/auth/login")), "Sign-in failed. Try again."],
    ["signup", () => signup(malformed("/api/auth/signup")), "Sign-up failed. Try again."],
    ["forgot-password", () => forgot(malformed("/api/auth/forgot-password")), "Something went wrong. Try again."],
    ["reset-password", () => reset(malformed("/api/auth/reset-password")), "Something went wrong. Try again."],
  ])("%s", async (_name, run, message) => {
    await expectGeneric(await run(), message);
  });

  it("slides: malformed JSON is an expected validation failure", async () => {
    await loggedInUser();
    const params = { params: Promise.resolve({ id: randomUUID() }) };
    const patchRes = await slidesPatch(malformed("/api/slides/x", "PATCH"), params);
    expect(patchRes.status).toBe(400);
    expect(await patchRes.json()).toEqual({ error: "Invalid request." });
    const createRes = await slidesCreate(malformed("/api/slides"));
    expect(createRes.status).toBe(400);
    expect(await createRes.json()).toEqual({ error: "Invalid request." });
  });

  it("slides: corrupt stored data returns a generic 500", async () => {
    const user = await loggedInUser();
    const deck = await testDb.slideDeck.create({
      data: { orgId: user.orgId, userId: user.id, title: "Broken", slides: "{not json" },
    });
    const req = new NextRequest(`http://localhost/api/slides/${deck.id}`);
    await expectGeneric(
      await slidesGetOne(req, { params: Promise.resolve({ id: deck.id }) }),
      "Something went wrong. Please try again.",
    );
  });

  it("diagrams: malformed JSON is an expected validation failure", async () => {
    await loggedInUser();
    const res = await diagrams(malformed("/api/diagrams"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Describe the diagram in 1 to 2000 characters and choose a supported type.");
    expect(body.error).not.toMatch(SECRET_MARKERS);
  });

  it("still returns the validation message for expected failures", async () => {
    const res = await login(
      new NextRequest("http://localhost/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "", password: "" }) }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Enter your email and password");
  });
});
