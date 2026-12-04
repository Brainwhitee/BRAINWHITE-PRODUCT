import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";

const sendMock = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

import { POST } from "@/app/api/book-demo/route";
import { demoRequestSchema } from "@/lib/demo-request";
import { buildDemoRequestPayload, submitDemoRequest } from "./demo-request-client";

const input = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  company: "Analytical Engines",
  teamSize: "10-50",
  techStack: "Next.js, Postgres",
  notes: "Seniors answer the same questions",
};

let ip = "";

// Routes the client helper's fetch to the real route handler (no network).
const routeFetch = ((url: string, init: RequestInit) =>
  POST(
    new Request(`http://localhost${url}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), "x-forwarded-for": ip },
    })
  )) as unknown as typeof fetch;

beforeEach(() => {
  ip = `2001:db8:${Math.floor(Math.random() * 65535).toString(16)}:${Date.now().toString(16).slice(-4)}::${Math.floor(Math.random() * 65535).toString(16)}`;
  sendMock.mockReset();
  sendMock.mockResolvedValue({ data: { id: "m1" }, error: null });
  vi.stubEnv("RESEND_API_KEY", "re_test_key");
  vi.stubEnv("DEMO_REQUEST_TO", "inbox@example.com");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.loginAttempt.deleteMany({ where: { key: { contains: ip } } });
});

describe("buildDemoRequestPayload", () => {
  it("produces a payload the book-demo schema accepts", () => {
    const parsed = demoRequestSchema.safeParse(buildDemoRequestPayload(input));
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.message).toContain("Codebase stack: Next.js, Postgres");
  });
});

describe("submitDemoRequest", () => {
  it("returns ok only after the route really sent the email, and persists the rate counter", async () => {
    const result = await submitDemoRequest(input, routeFetch);
    expect(result).toEqual({ ok: true });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0].html).toContain("Codebase stack: Next.js, Postgres");
    const row = await testDb.loginAttempt.findUnique({ where: { key: `book-demo:ip:${ip}` } });
    expect(row?.failures).toBe(1);
  });

  it("reports the validation error from the route and sends nothing", async () => {
    const result = await submitDemoRequest({ ...input, company: "" }, routeFetch);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/valid name, work email and company/i);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("reports not available when email is not configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const result = await submitDemoRequest(input, routeFetch);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/not configured/i);
  });

  it("reports failure when the email provider fails", async () => {
    sendMock.mockResolvedValue({ data: null, error: { message: "provider down" } });
    const result = await submitDemoRequest(input, routeFetch);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("provider down");
  });

  it("reports failure on a network error", async () => {
    const result = await submitDemoRequest(input, (() => Promise.reject(new Error("offline"))) as typeof fetch);
    expect(result.ok).toBe(false);
  });

  it("reports failure on a 200 response without success: true", async () => {
    const result = await submitDemoRequest(input, (async () => new Response("<html>", { status: 200 })) as typeof fetch);
    expect(result.ok).toBe(false);
  });
});
