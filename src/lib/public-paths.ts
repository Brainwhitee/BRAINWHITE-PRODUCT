// Public pages that do not require authentication
const PUBLIC_EXACT_PATHS = new Set([
  "/",
  "/how-it-works",
  "/security",
  "/pricing",
  "/product",
  "/architecture",
  "/terms",
  "/privacy",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  // Authenticated by CRON_SECRET inside the route. Exact match, so /api/cron/tick-x or /api/cron/tick/x stay protected.
  "/api/cron/tick",
  // The durable job runner is public for the same reason and with the same exact-path boundary.
  "/api/jobs/run",
  "/book-demo",
]);

// Public path prefixes. A prefix matches itself and anything below it ("/invite", "/invite/x"), never a
// sibling that merely starts with the same letters ("/inviteX", "/api/auth-evil").
const PUBLIC_PREFIXES = [
  "/invite",
  "/verify-email",
  "/api/auth",
  "/api/github",
  "/api/support-chat",
  "/api/book-demo",
  "/api/chat",
];

// Anything that could be read as a different path once decoded or normalised downstream is never public:
// dot segments, repeated or backslash separators, and percent-encoded dots, slashes or backslashes.
const AMBIGUOUS_PATH = /(?:^|\/)\.\.?(?:\/|$)|\/\/|\\|%2e|%2f|%5c/i;

export function isPublicPath(pathname: string): boolean {
  if (!pathname.startsWith("/") || AMBIGUOUS_PATH.test(pathname)) return false;
  const normalized = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (PUBLIC_EXACT_PATHS.has(normalized)) return true;
  return PUBLIC_PREFIXES.some((p) => normalized === p || normalized.startsWith(p + "/"));
}