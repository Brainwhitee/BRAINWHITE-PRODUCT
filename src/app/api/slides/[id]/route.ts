import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { deleteSlideDeck, getSlideDeck, slideSchema, updateSlideDeck } from "@/lib/domain/slides";
import { can } from "@/lib/rbac";
import { logServerError } from "@/lib/safe-error";
import { authorizeSlides, parseSlidesBody, slideIdSchema } from "@/lib/slides-api";

type Ctx = { params: Promise<{ id: string }> };

const updateSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(2000).optional(),
    slides: z.array(slideSchema).max(60).optional(),
  })
  .refine((v) => v.title !== undefined || v.description !== undefined || v.slides !== undefined);

const notFound = () => NextResponse.json({ error: "Deck not found" }, { status: 404 });

function serverError(action: string, err: unknown) {
  logServerError(`slides/${action}`, err);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const auth = await authorizeSlides("codebase:view");
    if ("response" in auth) return auth.response;
    const id = slideIdSchema.safeParse((await params).id);
    if (!id.success) return notFound();
    const deck = await getSlideDeck(id.data, auth.user.orgId);
    return deck ? NextResponse.json({ deck }) : notFound();
  } catch (err) {
    return serverError("read", err);
  }
}

// Editing or deleting needs the deck's author or someone who manages learning paths.
async function canModify(user: { id: string; role: string; orgId: string }, deckId: string) {
  if (can(user.role, "paths:manage")) return true;
  const deck = await db.slideDeck.findFirst({ where: { id: deckId, orgId: user.orgId }, select: { userId: true } });
  return deck?.userId === user.id;
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const auth = await authorizeSlides("codebase:view");
    if ("response" in auth) return auth.response;
    const id = slideIdSchema.safeParse((await params).id);
    if (!id.success) return notFound();
    const body = await parseSlidesBody(req, updateSchema);
    if ("response" in body) return body.response;
    if (!(await canModify(auth.user, id.data))) return notFound();

    const updated = await updateSlideDeck(id.data, auth.user.orgId, body.data);
    if (!updated) return notFound();
    await audit(auth.user.orgId, auth.user.id, "slides.updated", id.data);
    return NextResponse.json({ success: true });
  } catch (err) {
    return serverError("update", err);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const auth = await authorizeSlides("codebase:view");
    if ("response" in auth) return auth.response;
    const id = slideIdSchema.safeParse((await params).id);
    if (!id.success) return notFound();
    if (!(await canModify(auth.user, id.data))) return notFound();

    const deleted = await deleteSlideDeck(id.data, auth.user.orgId);
    if (!deleted) return notFound();
    await audit(auth.user.orgId, auth.user.id, "slides.deleted", id.data);
    return NextResponse.json({ success: true });
  } catch (err) {
    return serverError("delete", err);
  }
}