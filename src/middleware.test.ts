import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

function call(path: string, cookie?: string) {
  return middleware(
    new NextRequest(`http://localhost${path}`, {
      method: "POST",
      headers: cookie ? { cookie } : {},
    })
  );
}

describe("middleware public API paths", () => {
  it.each(["/api/book-demo", "/api/support-chat"])("lets logged-out requests through to %s", (path) => {
    const res = call(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("serves the /book-demo page to logged-out visitors without a redirect", () => {
    const res = middleware(new NextRequest("http://localhost/book-demo", { method: "GET" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("still redirects logged-out requests to a non-public API path to /login", () => {
    const res = call("/api/organizations");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?redirect=%2Fapi%2Forganizations");
  });

  it("lets a request with a session cookie through to a non-public path", () => {
    expect(call("/api/organizations", "pd_session=abc").status).toBe(200);
  });

  it("matches public prefixes only on a path segment boundary", () => {
    for (const path of ["/api/github/webhook", "/api/auth/login", "/invite/abc", "/api/chat"]) {
      expect(call(path).status).toBe(200);
    }
    for (const path of ["/api/githubx", "/api/chatty", "/api/authz/admin", "/invitations"]) {
      const res = call(path);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/login?redirect=");
    }
  });
});
