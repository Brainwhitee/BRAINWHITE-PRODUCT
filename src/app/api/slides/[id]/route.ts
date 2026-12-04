import { NextRequest, NextResponse } from "next/server";
import { logServerError } from "@/lib/safe-error";
import { requireUser } from "@/lib/auth";
import { getSlideDeck, deleteSlideDeck, updateSlideDeck } from "@/lib/domain/slides";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const deck = await getSlideDeck(id, user.orgId);
    if (!deck) {
      return NextResponse.json({ error: "Deck not found" }, { status: 404 });
    }
    return NextResponse.json({ deck });
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const body = await req.json();
    await updateSlideDeck(id, user.orgId, body);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    logServerError("slides/update", err);
    return NextResponse.json({ error: "Failed to update deck. Try again." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await params;
    await deleteSlideDeck(id, user.orgId);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    logServerError("slides/delete", err);
    return NextResponse.json({ error: "Failed to delete deck. Try again." }, { status: 500 });
  }
}
