import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createSession, getUser, homeFor } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { resolveOAuthUser } from "@/lib/domain/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { appUrl } from "@/lib/config";
import { clientIpFromRequest } from "@/lib/public-form";
import { OAUTH_CALLBACK_LIMIT, OAUTH_CALLBACK_WINDOW_MS, rateLimitDb } from "@/lib/rate-limit";
import { linkVerifiedGithub } from "@/lib/domain/github-link";
import { oauthErrorCode, safeErrorTag } from "@/lib/log-safe";

interface StatePayload {
  nonce?: string;
  mode?: "login" | "signup" | "link";
  userId?: string | null;
  redirectUri?: string | null;
  authRedirect?: string | null;
  createdAt?: number;
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const rawCookieMode = req.cookies.get("gh_mode")?.value;
  const expectedStateCookie = req.cookies.get("gh_state")?.value;

  // 1. Decrypt the state payload (AES-256-GCM, so it cannot be forged). It is only trusted after
  // the state is also matched to the browser via the httpOnly gh_state cookie (step 2).
  let statePayload: StatePayload | null = null;
  if (state) {
    try {
      const decrypted = decrypt(state);
      statePayload = JSON.parse(decrypted) as StatePayload;
    } catch {
      statePayload = null;
    }
  }

  // Determine mode: prioritize verified payload, fallback to cookie, fallback to "login"
  const mode: "login" | "signup" | "link" =
    statePayload?.mode === "link" || rawCookieMode === "link"
      ? "link"
      : statePayload?.mode === "signup" || rawCookieMode === "signup"
      ? "signup"
      : "login";

  const fail = (reason: string) => {
    const targetPath = mode === "link" ? "/connect-github" : "/login";
    const url = new URL(targetPath, req.url);
    url.searchParams.set("error", reason);
    const res = NextResponse.redirect(url);
    res.cookies.delete("gh_state");
    res.cookies.delete("gh_mode");
    res.cookies.delete("gh_redirect_uri");
    res.cookies.delete("auth_redirect");
    return res;
  };

  try {
    // Per-IP cap on callback attempts: each successful signup creates a workspace.
    const ipLimit = await rateLimitDb(`oauth:github:ip:${clientIpFromRequest(req)}`, OAUTH_CALLBACK_LIMIT, OAUTH_CALLBACK_WINDOW_MS);
    if (!ipLimit.ok) return fail("github_rate_limited");

    if (!code || !state) {
      return fail("github_state_invalid");
    }

    // 2. The state must be bound to this browser: it has to equal the gh_state cookie set by /start.
    if (!expectedStateCookie || state !== expectedStateCookie) {
      return fail("github_state_invalid");
    }
    // Link mode additionally requires a fresh, decryptable payload that names the initiating user.
    const payloadFresh =
      typeof statePayload?.createdAt === "number" && Date.now() - statePayload.createdAt < 15 * 60 * 1000;
    if (mode === "link" && (!statePayload || !payloadFresh || !statePayload.userId)) {
      return fail("github_state_invalid");
    }
    if (statePayload && !payloadFresh) {
      return fail("github_state_invalid");
    }

    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();

    if (!clientId || !clientSecret) {
      return fail("github_not_configured");
    }

    // Determine redirectUri used during start
    const host = req.headers.get("x-forwarded-host") || req.nextUrl.host;
    const proto = req.headers.get("x-forwarded-proto") || (host.includes("localhost") ? "http" : "https");
    const base = host && !host.includes("0.0.0.0") ? `${proto}://${host}` : appUrl();
    const redirectUri =
      statePayload?.redirectUri ||
      req.cookies.get("gh_redirect_uri")?.value ||
      `${base}/api/auth/github/callback`;

    // 2. Exchange authorization code for access token
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    });

    let tokenJson = await tokenRes.json();

    // Resilient fallback: If GitHub returns redirect_uri_mismatch, retry without redirect_uri
    if (!tokenJson.access_token && (tokenJson.error === "redirect_uri_mismatch" || tokenJson.error === "bad_verification_code")) {
      console.warn("[github] Token exchange failed with", oauthErrorCode(tokenJson), "retrying without redirect_uri...");
      const retryRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
        }),
      });
      const retryJson = await retryRes.json();
      if (retryJson.access_token) {
        tokenJson = retryJson;
      }
    }

    const accessToken = tokenJson.access_token as string | undefined;
    if (!accessToken) {
      console.error("GitHub token exchange failed:", oauthErrorCode(tokenJson));
      return fail("github_token_failed");
    }

    // 3. Fetch GitHub User Profile
    const ghHeaders = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "brainwhite",
    };
    const ghRes = await fetch("https://api.github.com/user", { headers: ghHeaders });
    if (!ghRes.ok) {
      console.error("GitHub API /user fetch failed with status", ghRes.status);
      return fail("github_token_failed");
    }
    const gh = await ghRes.json();

    // 4. MODE = LINK (candidate or user connecting their GitHub account)
    if (mode === "link") {
      const me = await getUser();
      if (!me) {
        return fail("unauthorized");
      }
      // The GitHub identity may only be attached to the user who started the flow in this browser.
      if (statePayload?.userId !== me.id) {
        return fail("github_state_invalid");
      }

      const linkEmail =
        (typeof gh.email === "string" && gh.email ? gh.email.toLowerCase() : null) ||
        (me.email && me.email.includes("@") ? me.email.toLowerCase() : null) ||
        `${gh.login.toLowerCase()}@users.noreply.github.com`;

      const linked = await linkVerifiedGithub(me.id, {
        id: String(gh.id),
        login: String(gh.login),
        email: linkEmail,
        tokenEnc: encrypt(accessToken),
      });
      if (!linked.ok) {
        await audit(me.orgId, me.id, "github.link_denied", `${linked.reason}:${gh.login}`);
        return fail(linked.reason === "identity_taken" ? "github_identity_taken" : "github_already_connected");
      }
      await audit(me.orgId, me.id, "github.linked", gh.login);
      const res = NextResponse.redirect(new URL("/learn", req.url));
      res.cookies.delete("gh_state");
      res.cookies.delete("gh_mode");
      res.cookies.delete("gh_redirect_uri");
      res.cookies.delete("auth_redirect");
      return res;
    }

    // 5. MODE = LOGIN / SIGNUP
    // Only the primary, verified address from /user/emails is trusted. The profile email
    // (gh.email) carries no verification flag and is ignored.
    let email: string | null = null;
    try {
      const emailsRes = await fetch("https://api.github.com/user/emails", { headers: ghHeaders });
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as { email: string; primary: boolean; verified: boolean }[] | undefined;
        const primary = Array.isArray(emails) ? emails.find((e) => e.primary && e.verified) : undefined;
        email = primary?.email ?? null;
      }
    } catch (e) {
      console.warn("Could not fetch user emails from GitHub:", safeErrorTag(e));
    }
    const emailVerified = email !== null;
    const resolved = await resolveOAuthUser(
      db,
      {
        provider: "GITHUB",
        providerUserId: String(gh.id),
        email,
        emailVerified,
        name: gh.name || gh.login,
        username: gh.login,
        accessToken,
      },
      mode
    );

    if (!resolved.ok) {
      const errCode =
        resolved.code === "oauth_no_email"
          ? "github_no_email"
          : resolved.code === "oauth_email_unverified"
            ? "github_email_unverified"
            : "github_no_account";
      return fail(errCode);
    }

    const user = await db.user.findUniqueOrThrow({ where: { id: resolved.data.userId } });
    await audit(
      user.orgId,
      user.id,
      resolved.data.linked ? "auth.login_github" : "auth.signup_github"
    );
    await createSession(user.id);

    const authRedirect =
      statePayload?.authRedirect || req.cookies.get("auth_redirect")?.value;
    const target =
      authRedirect && authRedirect.startsWith("/") && !authRedirect.startsWith("//")
        ? authRedirect
        : homeFor(user.role);

    const res = NextResponse.redirect(new URL(target, req.url));
    res.cookies.delete("gh_state");
    res.cookies.delete("gh_mode");
    res.cookies.delete("gh_redirect_uri");
    res.cookies.delete("auth_redirect");
    return res;
  } catch (err: unknown) {
    console.error("GitHub OAuth callback unhandled error:", safeErrorTag(err));
    return fail("github_token_failed");
  }
}
