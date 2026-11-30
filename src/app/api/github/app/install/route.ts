import { NextRequest, NextResponse } from "next/server";
import { getUser, getSessionToken } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  INSTALL_STATE_COOKIE,
  INSTALL_STATE_PATH,
  INSTALL_STATE_TTL_SECONDS,
  githubAppInstallUrl,
  issueInstallState,
} from "@/lib/domain/github-app-state";

// Starts the GitHub App install flow: sets a short-lived cookie bound to this session/user/org and
// sends `state` to GitHub. The setup callback refuses to bind anything without a matching cookie.
export async function GET(req: NextRequest) {
  const user = await getUser();
  const sessionToken = await getSessionToken();
  if (!user || !sessionToken || !can(user.role, "codebase:manage")) {
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("error", "unauthorized");
    return NextResponse.redirect(loginUrl);
  }

  const { nonce, cookieValue } = issueInstallState({ sessionToken, userId: user.id, orgId: user.orgId });
  const res = NextResponse.redirect(githubAppInstallUrl(nonce));
  res.cookies.set(INSTALL_STATE_COOKIE, cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: INSTALL_STATE_PATH,
    maxAge: INSTALL_STATE_TTL_SECONDS,
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
