import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { can, type Permission } from "@/lib/rbac";
import { rejectOversizedBody, readJson } from "@/lib/public-form";

export const slideIdSchema = z.string().min(1).max(64).regex(/^[\w-]+$/);

type SessionUser = NonNullable<Awaited<ReturnType<typeof getUser>>>;

// Session + role check for slide routes. Returns the user or the 401/403 response to send back.
export async function authorizeSlides(perm: Permission): Promise<{ user: SessionUser } | { response: NextResponse }> {
  const user = await getUser();
  if (!user) return { response: NextResponse.json({ error: "Please sign in." }, { status: 401 }) };
  if (!can(user.role, perm)) return { response: NextResponse.json({ error: "You do not have access to slide decks." }, { status: 403 }) };
  return { user };
}

// Reads a size-limited JSON body validated by `schema`, or returns the 4xx response to send back.
export async function parseSlidesBody<S extends z.ZodTypeAny>(
  req: Request,
  schema: S
): Promise<{ data: z.infer<S> } | { response: NextResponse }> {
  const tooLarge = rejectOversizedBody(req, 512 * 1024);
  if (tooLarge) return { response: tooLarge };
  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return { response: NextResponse.json({ error: "Invalid request." }, { status: 400 }) };
  return { data: parsed.data };
}
