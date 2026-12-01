import { createHmac, timingSafeEqual } from "crypto";
import { newToken } from "../crypto";

// Binds the GitHub App install flow to the browser session that started it (CSRF / login-CSRF defence).
// The cookie carries `exp.nonce.mac` where mac = HMAC-SHA256(sessionToken, nonce|userId|orgId|exp).
// Keying on the session token ties it to this session and needs no new secret or schema; the nonce is
// also sent to GitHub as `state` and must round-trip back to the callback.
export const INSTALL_STATE_COOKIE = "bw_gh_install_state";
export const INSTALL_STATE_PATH = "/api/github/app";
export const INSTALL_STATE_TTL_SECONDS = 10 * 60;

type Subject = { sessionToken: string; userId: string; orgId: string };

const mac = (s: Subject, nonce: string, exp: number) =>
  createHmac("sha256", s.sessionToken).update(`${nonce}|${s.userId}|${s.orgId}|${exp}`).digest("base64url");

export function issueInstallState(s: Subject, nowMs = Date.now()): { nonce: string; cookieValue: string } {
  const nonce = newToken();
  const exp = Math.floor(nowMs / 1000) + INSTALL_STATE_TTL_SECONDS;
  return { nonce, cookieValue: `${exp}.${nonce}.${mac(s, nonce, exp)}` };
}

export function verifyInstallState(
  s: Subject,
  cookieValue: string | undefined,
  state: string | null,
  nowMs = Date.now(),
): boolean {
  if (!cookieValue || !state) return false;
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return false;
  const [expRaw, nonce, given] = parts;
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || exp < Math.floor(nowMs / 1000)) return false;

  const a = Buffer.from(given);
  const b = Buffer.from(mac(s, nonce, exp));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

  const x = Buffer.from(state);
  const y = Buffer.from(nonce);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function githubAppInstallUrl(nonce: string): string {
  const slug = process.env.GITHUB_APP_SLUG || "brainwhite";
  const url = new URL(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`);
  url.searchParams.set("state", nonce);
  return url.toString();
}
