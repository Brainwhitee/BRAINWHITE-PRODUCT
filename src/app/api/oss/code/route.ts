import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";
import { readablePublicRepo } from "@/lib/domain/oss-explore";

const query = z.object({ repoId: z.string().min(1).max(64), path: z.string().min(1).max(1024) });

// File content of a shared public repo for the OSS explorer's code pane (stored content is already redacted at
// import). Same authorization as /api/oss/graph.
export async function GET(req: NextRequest) {
  if (!isOssModeEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const me = await getUser();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const parsed = query.safeParse({ repoId: sp.get("repoId") ?? "", path: sp.get("path") ?? "" });
  if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const repo = await readablePublicRepo(db, me, parsed.data.repoId);
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });
  const f = await db.file.findFirst({
    where: { repoId: repo.id, path: parsed.data.path, deletedAt: null },
    select: { content: true, language: true, path: true },
  });
  if (!f) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ...f, commit: repo.commit });
}
