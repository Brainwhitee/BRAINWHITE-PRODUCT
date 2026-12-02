import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";
import { readablePublicRepo } from "@/lib/domain/oss-explore";
import { loadGraph } from "@/lib/graph-data";
import { loadMap } from "@/lib/graph-map";

const query = z.object({
  repoId: z.string().min(1).max(64),
  level: z.enum(["module", "file", "symbol", "full"]).default("module"),
  focus: z.string().max(512).nullish(),
});

// Graph of a shared public repo for the OSS explorer. Authorizes with canReadPublicRepo, never graphAccess, so a
// team repo id (or a disabled flag) is a 404 here.
export async function GET(req: NextRequest) {
  if (!isOssModeEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const me = await getUser();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const parsed = query.safeParse({ repoId: sp.get("repoId") ?? "", level: sp.get("level") ?? undefined, focus: sp.get("focus") });
  if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const repo = await readablePublicRepo(db, me, parsed.data.repoId);
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (parsed.data.level === "full") return NextResponse.json(await loadMap(repo.id));
  const data = await loadGraph(repo.id, parsed.data.level, parsed.data.focus ?? null);
  if (!data) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(data);
}
