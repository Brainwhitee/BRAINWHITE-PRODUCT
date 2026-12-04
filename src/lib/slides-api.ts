import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { can, type Permission } from "@/lib/rbac";


export const slideIdSchema = z.string().min(1).max(64).regex(/^[\w-]+$/);

type SessionUser = NonNullable<Awaited<ReturnType<typeof getUser>>>;

// Session + role check for slide routes. Returns the user or the 401/403 response to send back.
export async function authorizeSlides(perm: Permission): Promise<{ user: SessionUser } | { response: NextResponse }> {
  const user = await getUser();
  if (!user) return { response: NextResponse.json({ error: "Please sign in." }, { status: 401 }) };
  if (!can(user.role, perm)) return { response: NextResponse.json({ error: "You do not have access to slide decks." }, { status: 403 }) };
  return { user };
}

export const MAX_SLIDES_BODY_BYTES = 512 * 1024;

const tooLargeResponse = () => NextResponse.json({ error: "Request is too large." }, { status: 413 });

// Reads the request body as text, never holding more than maxBytes. Does not trust Content-Length:
// a declared length is only used to fail fast, the bytes actually received are counted.
// Returns null when the body exceeds the cap or the declared length is not a valid number.
export async function readBodyWithCap(req: Request, maxBytes: number): Promise<string | null> {
  const declared = req.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim()) || Number(declared) > maxBytes) return null;
  }
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Reads a size-limited JSON body validated by `schema`, or returns the 4xx response to send back.
export async function parseSlidesBody<S extends z.ZodTypeAny>(
  req: Request,
  schema: S
): Promise<{ data: z.infer<S> } | { response: NextResponse }> {
  const text = await readBodyWithCap(req, MAX_SLIDES_BODY_BYTES);
  if (text === null) return { response: tooLargeResponse() };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { response: NextResponse.json({ error: "Invalid request." }, { status: 400 }) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { response: NextResponse.json({ error: "Invalid request." }, { status: 400 }) };
  return { data: parsed.data };
}