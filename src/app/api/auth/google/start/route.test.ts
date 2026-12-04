import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

const req = (qs = "") => new NextRequest(`http://localhost:3000/api/auth/google/start${qs}`);

function setCookies(res: Response) {
  return res.headers.getSetCookie();
}

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-google-client");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/auth/google/start cookies", () => {
  it("marks every OAuth cookie Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await GET(req("?mode=signup&redirect=/learn"));
    const cookies = setCookies(res);
    expect(cookies.map((c) => c.split("=")[0]).sort()).toEqual(["auth_redirect", "g_mode", "g_redirect_uri", "g_state"]);
    for (const c of cookies) {
      expect(c).toMatch(/;\s*Secure/i);
      expect(c).toMatch(/HttpOnly/i);
      expect(c).toMatch(/SameSite=lax/i);
    }
  });

  it("does not set Secure outside production so localhost still works", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const res = await GET(req());
    for (const c of setCookies(res)) expect(c).not.toMatch(/;\s*Secure/i);
  });

  it("redirects to login with a not-configured error when the client id is absent", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const res = await GET(req());
    expect(new URL(res.headers.get("location") as string).searchParams.get("error")).toBe("google_not_configured");
    expect(setCookies(res)).toHaveLength(0);
  });
});
