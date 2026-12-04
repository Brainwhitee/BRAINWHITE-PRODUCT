import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "../../../../../../tests/setup";

import { GET } from "./route";

// Requests come from fixed test IPs whose rate-limit buckets are cleared around every test.
const RATE_IP = "198.51.100.88";
const OTHER_IP = "198.51.100.89";
const ipKeys = [RATE_IP, OTHER_IP].map((ip) => `oauth:google:ip:${ip}`);
const realFetch = globalThis.fetch;

function callback(ip: string) {
  // State does not match the (absent) g_state cookie, so no provider call is ever made.
  return new NextRequest("http://localhost:3000/api/auth/google/callback?code=abc&state=forged", {
    headers: { "x-real-ip": ip },
  });
}

const errorOf = (res: Response) => new URL(res.headers.get("location") as string).searchParams.get("error");

beforeEach(async () => {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    throw new Error(`unexpected fetch ${String(input)}`);
  }) as typeof fetch;
  await testDb.loginAttempt.deleteMany({ where: { key: { in: ipKeys } } });
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  await testDb.loginAttempt.deleteMany({ where: { key: { in: ipKeys } } });
});

describe("GET /api/auth/google/callback (rate limit)", () => {
  it("redirects with google_rate_limited once one IP exceeds the callback budget", async () => {
    const responses = await Promise.all(Array.from({ length: 25 }, () => GET(callback(RATE_IP))));
    const errors = responses.map(errorOf);
    expect(errors.filter((e) => e === "google_state_invalid")).toHaveLength(20);
    expect(errors.filter((e) => e === "google_rate_limited")).toHaveLength(5);
    for (const r of responses) {
      expect(new URL(r.headers.get("location") as string).pathname).toBe("/login");
    }
    const row = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: `oauth:google:ip:${RATE_IP}` } });
    expect(row.failures).toBe(25);
  });

  it("does not limit a different IP", async () => {
    for (let i = 0; i < 21; i++) await GET(callback(RATE_IP));
    expect(errorOf(await GET(callback(RATE_IP)))).toBe("google_rate_limited");
    expect(errorOf(await GET(callback(OTHER_IP)))).toBe("google_state_invalid");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
