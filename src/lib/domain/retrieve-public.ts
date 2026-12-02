// Retrieval for OSS mode chat: the same candidate narrowing and ranking as retrieve(), but over exactly one
// SYSTEM-org PUBLIC_SHARED repository. It never reads handouts or any TEAM org row: every query is pinned to the
// one repo id, and that id is re-checked against the SYSTEM org here (not only by the caller). Kept separate from
// retrieve() so the team path is not touched.
import { Prisma } from "@prisma/client";
import { db, type DbClient } from "../db";
import { SYSTEM_ORG_SLUG } from "./oss";
import { queryTerms, rankDocs, type RankDoc } from "./rank";

export type PublicSnippet = {
  n: number;
  kind: "code";
  repoId: string;
  path: string;
  start: number;
  end: number;
  title: string;
  text: string;
  score: number;
  commit: string | null; // commit the chunk was indexed at, else the repo's last synced commit
};

const MAX_FILES = 300;
const MAX_CHUNKS = 600;

export async function retrievePublic(
  repoId: string,
  question: string,
  opts: { limit?: number; client?: DbClient } = {},
): Promise<PublicSnippet[]> {
  const client = opts.client ?? db;
  const tokens = queryTerms(question);
  if (tokens.length === 0 || !repoId) return [];

  const system = await client.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG }, select: { id: true, kind: true } });
  if (!system || system.kind !== "SYSTEM") return [];
  const repo = await client.repository.findFirst({
    where: { id: repoId, orgId: system.id, visibility: "PUBLIC_SHARED" },
    select: { id: true, lastSyncedSha: true },
  });
  if (!repo) return [];
  const pats = tokens.map((t) => `%${t}%`);

  const hitFiles = await client.$queryRaw<{ path: string }[]>(Prisma.sql`
    SELECT f."path" FROM "File" f
    WHERE f."repoId" = ${repo.id} AND f."deletedAt" IS NULL AND (f."path" ILIKE ANY(${pats}) OR f."content" ILIKE ANY(${pats}))
    ORDER BY f."path" LIMIT ${MAX_FILES}`);

  const chunks = await client.chunk.findMany({
    where: {
      repoId: repo.id,
      module: { repoId: repo.id },
      status: { not: "DEPRECATED" },
      OR: [
        ...tokens.map((t) => ({ title: { contains: t, mode: "insensitive" as const } })),
        ...tokens.map((t) => ({ summary: { contains: t, mode: "insensitive" as const } })),
        ...(hitFiles.length ? [{ filePath: { in: hitFiles.map((f) => f.path) } }] : []),
      ],
    },
    orderBy: { id: "asc" },
    take: MAX_CHUNKS,
  });

  const wantedPaths = [...new Set(chunks.map((c) => c.filePath))];
  const files = wantedPaths.length
    ? await client.file.findMany({ where: { repoId: repo.id, path: { in: wantedPaths }, deletedAt: null }, select: { id: true, path: true, content: true } })
    : [];
  const fileByPath = new Map(files.map((f) => [f.path, f]));

  const meta = new Map<string, PublicSnippet>();
  const docs: RankDoc[] = [];
  for (const c of chunks) {
    const f = fileByPath.get(c.filePath);
    if (!f) continue;
    const body = f.content.split("\n").slice(c.startLine - 1, c.endLine).join("\n");
    docs.push({ id: c.id, fileKey: f.id, path: c.filePath, title: c.title, summary: c.summary, body });
    meta.set(c.id, {
      n: 0, kind: "code", repoId: repo.id, path: c.filePath, start: c.startLine, end: c.endLine, title: c.title, text: "", score: 0,
      commit: c.sha ?? repo.lastSyncedSha,
    });
  }

  const fileIds = files.map((f) => f.id);
  const edgeRows = fileIds.length
    ? await client.graphEdge.findMany({ where: { repoId: repo.id, type: "IMPORTS", OR: [{ fromId: { in: fileIds } }, { toId: { in: fileIds } }] }, select: { fromId: true, toId: true }, take: 5000 })
    : [];

  return rankDocs(docs, question, { edges: edgeRows.map((e) => [e.fromId, e.toId]), limit: opts.limit ?? 5 }).map((r, i) => ({
    ...meta.get(r.doc.id)!, n: i + 1, text: r.doc.body.slice(0, 2500), score: Math.round(r.score * 100) / 100,
  }));
}
