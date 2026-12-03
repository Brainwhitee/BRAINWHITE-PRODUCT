import { SignJWT, importPKCS8 } from "jose";
import { createPrivateKey } from "crypto";
import { db } from "../db";
import { decrypt } from "../crypto";

export const GITHUB_FETCH_TIMEOUT_MS = 10_000;
const timeout = () => AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS);

export function isGitHubAppConfigured(): boolean {
  return Boolean(process.env.GITHUB_APP_ID && process.env.GITHUB_APP_PRIVATE_KEY);
}

// Signs an RS256 JWT using GITHUB_APP_PRIVATE_KEY with issuer GITHUB_APP_ID
export async function getAppJwt(): Promise<string | null> {
  const appId = process.env.GITHUB_APP_ID;
  const rawKey = process.env.GITHUB_APP_PRIVATE_KEY;
  if (!appId || !rawKey) return null;

  // Normalize PEM key formatting (handling \n strings in env vars)
  let pem = rawKey.trim();
  if (pem.includes("\\n")) {
    pem = pem.replace(/\\n/g, "\n");
  }

  try {
    const keyObject = createPrivateKey(pem);
    const pkcs8Pem = keyObject.export({ type: "pkcs8", format: "pem" }) as string;
    const privateKey = await importPKCS8(pkcs8Pem, "RS256");

    const now = Math.floor(Date.now() / 1000);
    return await new SignJWT({})
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt(now - 60) // 60s in past for clock drift
      .setExpirationTime(now + 9 * 60) // 9 minutes expiration
      .setIssuer(String(appId))
      .sign(privateKey);
  } catch (err) {
    console.error("[github-app] Error signing App JWT:", err);
    return null;
  }
}

export function isGitHubAppUserAuthConfigured(): boolean {
  return Boolean(process.env.GITHUB_APP_CLIENT_ID && process.env.GITHUB_APP_CLIENT_SECRET);
}

export type InstallationOwnership = "owned" | "denied" | "unavailable";

type InstallationAccount = { id?: number; login?: string; type?: string };
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

// Proves the signed-in GitHub user may administer `installationId`: exchanges the one-time OAuth `code`
// GitHub appends to the setup URL, finds the installation among those visible to that user token, then
// requires the user to administer the installation's account:
//   - Organization account: the user's membership there is an active "admin" (owner).
//   - User account: the installation belongs to the same GitHub user id.
// Being able to see an installation (e.g. as an org member or repo collaborator) is not enough.
// Fails closed: anything other than a confirmed admin is never "owned". The org-membership lookup needs the
// GitHub App's "Organization members: read" permission; without it the result is "unavailable".
export async function verifyInstallationOwnership(code: string, installationId: string): Promise<InstallationOwnership> {
  const clientId = process.env.GITHUB_APP_CLIENT_ID;
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET;
  if (!clientId || !clientSecret) return "unavailable";

  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "brainwhite" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
      signal: timeout(),
    });
    if (!tokenRes.ok) return "unavailable";
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) return "denied"; // bad, expired or reused code

    const userGet = (path: string) =>
      fetch(`https://api.github.com${path}`, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "brainwhite",
        },
        signal: timeout(),
      });

    let account: InstallationAccount | undefined;
    let found = false;
    for (let page = 1; page <= 10 && !found; page++) {
      const res = await userGet(`/user/installations?per_page=100&page=${page}`);
      if (!res.ok) return "unavailable";
      const data = (await res.json()) as { installations?: { id: number; account?: InstallationAccount }[] };
      const list = data.installations ?? [];
      const hit = list.find((i) => String(i.id) === installationId);
      if (hit) {
        found = true;
        account = hit.account;
      } else if (list.length < 100) break;
    }
    if (!found) return "denied";

    if (account?.type === "Organization") {
      if (!account.login || !GITHUB_LOGIN.test(account.login)) return "denied";
      const res = await userGet(`/user/memberships/orgs/${account.login}`);
      if (res.status === 404) return "denied"; // not a member of the account
      if (!res.ok) return "unavailable"; // includes 403 when the App lacks the members permission
      const m = (await res.json()) as { role?: string; state?: string };
      return m.role === "admin" && m.state === "active" ? "owned" : "denied";
    }

    if (account?.type === "User") {
      const res = await userGet("/user");
      if (!res.ok) return "unavailable";
      const me = (await res.json()) as { id?: number };
      return typeof me.id === "number" && typeof account.id === "number" && me.id === account.id ? "owned" : "denied";
    }

    return "denied"; // unknown account type or no account info
  } catch (err) {
    console.error("[github-app] Installation ownership check failed:", err instanceof Error ? err.name : "unknown");
    return "unavailable";
  }
}
// In-memory token cache for short-lived installation access tokens
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function getInstallationAccessToken(installationId: string): Promise<string | null> {
  const cached = tokenCache.get(installationId);
  const now = Date.now();
  if (cached && cached.expiresAt - now > 5 * 60 * 1000) {
    return cached.token;
  }

  const jwt = await getAppJwt();
  if (!jwt) return null;

  try {
    const res = await fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "brainwhite",
      },
      signal: timeout(),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error(`[github-app] Installation token exchange failed (${res.status}): ${errText}`);
      return null;
    }

    const data = await res.json();
    const token = data.token as string | undefined;
    const expiresAt = data.expires_at ? new Date(data.expires_at).getTime() : now + 50 * 60 * 1000;
    if (token) {
      tokenCache.set(installationId, { token, expiresAt });
      return token;
    }
    return null;
  } catch (err) {
    console.error("[github-app] Failed to get installation token:", err);
    return null;
  }
}

// Resolves the GitHub token a tenant may act with:
// 1. GitHub App installation token (preferred multi-tenant)
// 2. The organisation's own encrypted PAT
// Returns null when neither works. The server GITHUB_TOKEN is never used on behalf of a tenant: callers
// must treat null as "GitHub not connected" (public data only, or ask the user to reconnect).
export async function getOrgGithubToken(orgId: string): Promise<string | null> {
  const org = await db.organisation.findUnique({ where: { id: orgId } });
  if (!org) return null;

  if (org.githubInstallationId) {
    const appToken = await getInstallationAccessToken(org.githubInstallationId);
    if (appToken) return appToken;
  }

  if (org.githubTokenEnc) {
    try {
      const pat = decrypt(org.githubTokenEnc);
      if (pat) return pat;
    } catch (err) {
      console.warn(`[github-app] Stored GitHub token for org ${orgId} cannot be decrypted; reconnect required:`, err instanceof Error ? err.name : "unknown");
    }
  }

  return null;
}