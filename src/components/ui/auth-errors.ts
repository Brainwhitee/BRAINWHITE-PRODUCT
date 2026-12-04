// Maps auth error codes from ?error= (OAuth callbacks, token links) to user-facing messages.
const ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured. Please use email or GitHub.",
  google_state_invalid: "Google authentication failed. Please try again.",
  google_token_failed: "Google authentication failed. Please try again.",
  google_no_email: "Your Google account did not share an email address. Use email sign-up instead.",
  google_email_unverified: "Google has not verified your email address. Verify it with Google, then try again.",
  google_no_account: "No Brainwhite account uses this Google profile. Create an account first.",
  github_not_configured: "GitHub sign-in is not configured. Please use email or Google.",
  github_state_invalid: "GitHub authentication failed. Please try again.",
  github_token_failed: "GitHub authentication failed. Please try again.",
  github_no_email: "Your GitHub account did not share a verified email. Add one at github.com/settings/emails, then retry.",
  github_email_unverified: "GitHub has not verified an email address for your account. Verify one at github.com/settings/emails, then retry.",
  github_no_account: "No Brainwhite account uses this GitHub profile. Create an account first.",
  github_rate_limited: "Too many sign-in attempts. Please wait a few minutes and try again.",
  google_rate_limited: "Too many sign-in attempts. Please wait a few minutes and try again.",
  signup_org_name_taken: "That organisation name is taken. Please choose another.",
  github_account_not_found: "No account linked to this GitHub profile. Sign up instead.",
  reset_token_invalid: "This reset link is invalid or expired. Request a new one.",
  verify_token_invalid: "This verification link is invalid or expired.",
  oauth_no_email: "Provider did not share an email. Use email sign-up instead.",
  oauth_no_account: "No account linked to this provider. Sign up instead.",
  unauthorized: "Sign in to continue.",
};

// ?error= is attacker-controllable (anyone can send a crafted link), so an unknown code is never
// echoed back as text; it gets one generic message.
export const GENERIC_AUTH_ERROR = "Something went wrong while signing you in. Please try again.";

export function mapError(code: string): string {
  return Object.hasOwn(ERROR_MESSAGES, code) ? ERROR_MESSAGES[code] : GENERIC_AUTH_ERROR;
}

// The login/signup pages pass ?error= through as initialError; it is a code, never display text.
// Next.js gives an array when the param repeats, so only the first value is used.
export function initialAuthError(initialError?: string | string[]): string | null {
  const code = Array.isArray(initialError) ? initialError[0] : initialError;
  return code ? mapError(code) : null;
}