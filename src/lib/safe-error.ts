// Server-side error logging that is safe to ship to log aggregation: only the error class and a short code
// are recorded. Error messages and stacks can embed query parameters, emails, tokens or provider responses
// (Prisma, fetch and LLM clients all do), so they are never logged or returned to a client.
export function logServerError(tag: string, err: unknown): void {
  const name = err instanceof Error ? err.name : typeof err;
  const rawCode = typeof err === "object" && err !== null && "code" in err ? (err as { code?: unknown }).code : undefined;
  const code = typeof rawCode === "string" || typeof rawCode === "number" ? ` code=${String(rawCode).slice(0, 40)}` : "";
  console.error(`[${tag}] ${name}${code}`);
}