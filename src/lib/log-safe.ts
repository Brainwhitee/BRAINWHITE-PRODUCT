/**
 * Reduce an unknown thrown value to a short, non-sensitive tag for server logs.
 * Raw error objects and provider response bodies can contain tokens, codes or PII,
 * so only the error name and an optional string/number `code` are ever logged.
 */
export function safeErrorTag(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    const suffix = typeof code === "string" || typeof code === "number" ? ` (${String(code).slice(0, 64)})` : "";
    return `${err.name}${suffix}`;
  }
  return "UnknownError";
}

/** Pick only the OAuth `error` code string from a provider JSON response, never the body. */
export function oauthErrorCode(body: unknown): string {
  if (body && typeof body === "object") {
    const code = (body as { error?: unknown }).error;
    if (typeof code === "string" && /^[a-z0-9_.-]{1,64}$/i.test(code)) return code;
  }
  return "unknown";
}
