import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../middleware";
import { isPublicPath } from "./public-paths";

describe("isPublicPath", () => {
  it.each([
    "/",
    "/login",
    "/login/",
    "/signup",
    "/book-demo",
    "/invite",
    "/invite/",
    "/invite/abc123",
    "/verify-email",
    "/verify-email/token",
    "/api/auth",
    "/api/auth/github/callback",
    "/api/github/app/callback",
    "/api/support-chat",
    "/api/book-demo",
    "/api/chat",
    "/api/chat/stream",
    "/api/cron/tick",
    "/api/cron/tick/",
    "/api/jobs/run",
    "/api/jobs/run/",
  ])("allows %s", (path) => {
    expect(isPublicPath(path)).toBe(true);
  });

  it.each([
    // sibling paths that only share a prefix
    "/loginx",
    "/login/extra",
    "/signupx",
    "/invitee",
    "/inviteX/abc",
    "/verify-emailx",
    "/api/auth-evil",
    "/api/authz",
    "/api/auth2/x",
    "/api/github-admin",
    "/api/githubx/app",
    "/api/chatter",
    "/api/chat-admin",
    "/api/support-chatbot",
    "/api/book-demos",
    // the cron route is an exact path, never a prefix
    "/api/cron",
    "/api/cron/tick-x",
    "/api/cron/tick/x",
    "/api/cron/tickx",
    // the job runner route is an exact path, never a prefix
    "/api/jobs",
    "/api/jobs/run-x",
    "/api/jobs/run/x",
    "/api/jobs/runx",
    "/api/jobs/run/../../organizations",
    "/api/jobs/run%2F..%2Forganizations",
    "/api/cron/tick/../../organizations",
    "/api/cron/tick%2F..%2Forganizations",
    "/api/cron/tick//",
    // dot segments
    "/invite/..",
    "/invite/../",
    "/invite/../dashboard",
    "/api/auth/../organizations",
    "/invite/./x",
    "/./login",
    // encoded variants (never decoded, never matched as public)
    "/%6Cogin",
    "/invite%2F..%2Fdashboard",
    "/invite%2f..%2fdashboard",
    "/invite/%2e%2e/dashboard",
    "/invite/%2E%2E/dashboard",
    "/api/auth%2F..%2Forganizations",
    "/api/auth%5C..%5Cx",
    "/invite%252F..%252Fx",
    // separators and shape
    "/invite//x",
    "//login",
    "/invite\\..\\x",
    "login",
    "",
    // ordinary protected paths
    "/dashboard",
    "/api/organizations",
    "/projects",
  ])("denies %s", (path) => {
    expect(isPublicPath(path)).toBe(false);
  });
});

describe("middleware public path boundary", () => {
  const req = (path: string) => middleware(new NextRequest(`http://localhost${path}`));

  it.each(["/loginx", "/api/auth-evil", "/invitee", "/api/chatter"])("redirects logged-out requests for %s to /login", (path) => {
    const res = req(path);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?redirect=");
  });

  it("redirects an encoded traversal that stays literal in the pathname", () => {
    const res = req("/invite%2F..%2Fdashboard");
    expect(res.status).toBe(307);
  });

  it("does not let a dot-segment path ride on a public prefix", () => {
    // The URL parser collapses /invite/../dashboard to /dashboard before the middleware sees it.
    const res = req("/invite/../dashboard");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?redirect=%2Fdashboard");
  });

  it.each(["/login", "/invite/abc", "/api/auth/login", "/api/cron/tick", "/api/jobs/run"])("still serves %s without a session", (path) => {
    expect(req(path).status).toBe(200);
  });

  it.each(["/api/cron/tick/x", "/api/cron/tick-x", "/api/jobs/run/x", "/api/jobs/run-x"])("redirects logged-out requests for scheduler sibling %s", (path) => {
    expect(req(path).status).toBe(307);
  });

  it("lets a path through with a session cookie", () => {
    const res = middleware(new NextRequest("http://localhost/loginx", { headers: { cookie: "pd_session=abc" } }));
    expect(res.status).toBe(200);
  });
});
