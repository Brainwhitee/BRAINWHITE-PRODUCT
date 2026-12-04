import { z } from "zod";

const MAX_PAGE = 1000;

// ?page=N from the URL: a positive integer, anything else falls back to page 1.
export function parsePage(raw: string | undefined): number {
  const p = z.coerce.number().int().min(1).max(MAX_PAGE).safeParse(raw ?? 1);
  return p.success ? p.data : 1;
}
