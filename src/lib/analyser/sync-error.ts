// SyncRun.error is shown on the repository page to every viewer, so it must never carry raw exception text
// (URLs, file paths, SQL, tokens). Failures are mapped to a fixed set of user-safe messages; the detail that is
// safe to keep (error name and code, never the message) goes to the server log only.

export const SYNC_ERROR_TEXT = {
  rateLimit: "GitHub rate limit reached. Try again later.",
  download: "Could not download the repository from GitHub. Check the owner/name, branch and access permissions.",
  tooLarge: "Repository is too large to import.",
  location: "The repository location is not valid. Use owner/name for GitHub repositories.",
  localDisabled: "Local folder sources are not enabled on this server.",
  incremental: "A push could not be applied incrementally. A full sync was started instead.",
  unknown: "The sync failed. Try again; if it keeps failing, contact support.",
} as const;

export function classifySyncError(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  if (code === "REPO_TOO_LARGE") return SYNC_ERROR_TEXT.tooLarge;
  if (/rate limit/i.test(msg)) return SYNC_ERROR_TEXT.rateLimit;
  if (/must look like owner\/name/i.test(msg)) return SYNC_ERROR_TEXT.location;
  if (/local folder sources are disabled/i.test(msg)) return SYNC_ERROR_TEXT.localDisabled;
  if (/^GitHub (download|fetch|request) failed/i.test(msg) || /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(msg)) return SYNC_ERROR_TEXT.download;
  return SYNC_ERROR_TEXT.unknown;
}

// Name and code only: exception messages can contain secrets, tokens in URLs and file paths.
export function describeErrorForLog(e: unknown): string {
  if (!(e instanceof Error)) return "non-error thrown";
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" || typeof code === "number" ? `${e.name} (${code})` : e.name;
}