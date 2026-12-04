import { Prisma } from "@prisma/client";
import { db } from "../db";
import { queryTerms, rankDocs, type RankDoc } from "./rank";

export type Snippet = {
  n: number;
  kind: "code" | "handout";
  repoId?: string;
  path: string; // file path or handout filename
  start: number;
  end: number;
  title: string;
  text: string;
  score: number;
};

export const tokenize = queryTerms;

// Retrieval v2: Postgres narrows the candidates (ILIKE on file path/content and chunk title/summary, so file
// bodies of unrelated files never leave the database), then rank.ts scores them (BM25 + import-graph boost +
// token budget). Org-scoped (AI-07: never cross org). No schema change needed; a tsvector/GIN index can replace
// the ILIKE prefilter later without touching the ranker.
const MAX_FILES = 300;
const MAX_CHUNKS = 600;

type PathScope = { userId: string; pathId: string };
type RetrieveOptions = {
  currentChunkId?: string | null;
  limit?: number;
  handoutPathIds?: string[];
  // Candidate scope: code and handouts are limited to this ACTIVE assignment's path.
  // Staff callers leave it unset for the existing org-wide preview.
  pathScope?: PathScope;
};

type CodeScope = { chunkIds: string[]; repoIds: string[]; fileIds: string[] };

// LearningPath has no direct repository relation: its CHUNK PathItems are the allowlist. Resolve those
// items through an ACTIVE assignment, then resolve only same-org chunks and their files. A caller cannot
// widen this by passing a different item/chunk id to retrieve().
async function activePathCodeScope(orgId: string, scope: PathScope): Promise<CodeScope | null> {
  const assignment = await db.assignment.findFirst({
    where: {
      orgId,
      userId: scope.userId,
      pathId: scope.pathId,
      status: "ACTIVE",
      path: { orgId },
    },
    select: {
      path: {
        select: {
          sections: {
            select: {
              items: {
                where: { type: "CHUNK", refId: { not: null } },
                select: { refId: true },
              },
            },
          },
        },
      },
    },
  });
  if (!assignment) return null;

  const pathChunkIds = [
    ...new Set(
      assignment.path.sections
        .flatMap((section) => section.items)
        .map((item) => item.refId)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  if (pathChunkIds.length === 0) return { chunkIds: [], repoIds: [], fileIds: [] };

  const chunks = await db.chunk.findMany({
    where: {
      id: { in: pathChunkIds },
      status: { not: "DEPRECATED" },
      module: { repo: { orgId } },
    },
    select: { id: true, repoId: true, filePath: true },
  });
  if (chunks.length === 0) return { chunkIds: [], repoIds: [], fileIds: [] };

  const files = await db.file.findMany({
    where: {
      deletedAt: null,
      repo: { orgId },
      OR: chunks.map((chunk) => ({ repoId: chunk.repoId, path: chunk.filePath })),
    },
    select: { id: true },
  });

  return {
    chunkIds: chunks.map((chunk) => chunk.id),
    repoIds: [...new Set(chunks.map((chunk) => chunk.repoId))],
    fileIds: files.map((file) => file.id),
  };
}

export async function retrieve(
  orgId: string,
  question: string,
  opts: RetrieveOptions = {}
): Promise<Snippet[]> {
  const tokens = tokenize(question);
  if (tokens.length === 0) return [];
  const pats = tokens.map((t) => `%${t}%`);

  // Fail closed when a candidate scope was supplied but no matching ACTIVE assignment exists.
  const codeScope = opts.pathScope
    ? await activePathCodeScope(orgId, opts.pathScope)
    : undefined;
  if (opts.pathScope && !codeScope) return [];

  const current = opts.currentChunkId
    ? await db.chunk.findFirst({
        where: {
          AND: [
            { id: opts.currentChunkId },
            { module: { repo: { orgId } } },
            ...(codeScope
              ? [{ id: { in: codeScope.chunkIds } }, { repoId: { in: codeScope.repoIds } }]
              : []),
          ],
        },
      })
    : null;

  const fileScope = codeScope
    ? codeScope.fileIds.length > 0
      ? Prisma.sql`AND f."id" IN (${Prisma.join(codeScope.fileIds)})`
      : Prisma.sql`AND FALSE`
    : Prisma.empty;
  const hitFiles = await db.$queryRaw<{ id: string; repoId: string; path: string }[]>(Prisma.sql`
        SELECT f."id", f."repoId", f."path" FROM "File" f JOIN "Repository" r ON r."id" = f."repoId"
        WHERE r."orgId" = ${orgId} AND f."deletedAt" IS NULL ${fileScope}
          AND (f."path" ILIKE ANY(${pats}) OR f."content" ILIKE ANY(${pats}))
        LIMIT ${MAX_FILES}`);
  const fileKeys = new Set(hitFiles.map((f) => `${f.repoId}|${f.path}`));
  if (current) fileKeys.add(`${current.repoId}|${current.filePath}`);

  const chunkWhere: Prisma.ChunkWhereInput[] = [
    ...tokens.map((t) => ({ title: { contains: t, mode: "insensitive" as const } })),
    ...tokens.map((t) => ({ summary: { contains: t, mode: "insensitive" as const } })),
  ];
  const pathPairs = [...fileKeys].map((k) => { const [repoId, filePath] = k.split("|"); return { repoId, filePath }; });
  const chunks = await db.chunk.findMany({
    where: {
      module: { repo: { orgId } },
      status: { not: "DEPRECATED" },
      ...(codeScope
        ? { id: { in: codeScope.chunkIds }, repoId: { in: codeScope.repoIds } }
        : {}),
      OR: [...chunkWhere, ...pathPairs],
    },
    take: MAX_CHUNKS,
  });
  if (current && !chunks.some((c) => c.id === current.id)) chunks.push(current);

  const repoIds = [...new Set(chunks.map((c) => c.repoId))];
  const wantedPaths = [...new Set(chunks.map((c) => c.filePath))];
  const files = repoIds.length
    ? await db.file.findMany({
        where: {
          path: { in: wantedPaths },
          deletedAt: null,
          AND: [
            { repoId: { in: repoIds } },
            ...(codeScope
              ? [{ id: { in: codeScope.fileIds } }, { repoId: { in: codeScope.repoIds } }]
              : []),
          ],
        },
        select: { id: true, repoId: true, path: true, content: true },
      })
    : [];
  const fileByKey = new Map(files.map((f) => [`${f.repoId}|${f.path}`, f]));

  const meta = new Map<string, Snippet>();
  const docs: RankDoc[] = [];
  for (const c of chunks) {
    const f = fileByKey.get(`${c.repoId}|${c.filePath}`);
    if (!f) continue;
    const body = f.content.split("\n").slice(c.startLine - 1, c.endLine).join("\n");
    docs.push({ id: c.id, fileKey: f.id, path: c.filePath, title: c.title, summary: c.summary, body });
    meta.set(c.id, { n: 0, kind: "code", repoId: c.repoId, path: c.filePath, start: c.startLine, end: c.endLine, title: c.title, text: "", score: 0 });
  }

  // A candidate scope always wins over caller-supplied handout ids.
  const handoutPathIds = opts.pathScope ? [opts.pathScope.pathId] : opts.handoutPathIds;
  const handouts = await db.handout.findMany({
    where: {
      orgId,
      extractedText: { not: "" },
      ...(handoutPathIds ? { pathId: { in: handoutPathIds } } : {}),
    },
    select: { id: true, filename: true, extractedText: true },
  });
  for (const h of handouts) {
    const id = "handout:" + h.id;
    docs.push({ id, fileKey: id, path: h.filename, title: h.filename, summary: "", body: h.extractedText.slice(0, 6000) });
    meta.set(id, { n: 0, kind: "handout", path: h.filename, start: 1, end: 1, title: h.filename, text: "", score: 0 });
  }

  // Import edges touching the candidate files (graph boost); nodes are File ids. Candidate edges must
  // have both endpoints inside the path allowlist so unrelated code cannot influence ranking.
  const fileIds = files.map((f) => f.id);
  const edgeRows = fileIds.length
    ? await db.graphEdge.findMany({
        where: codeScope
          ? {
              repoId: { in: codeScope.repoIds },
              type: "IMPORTS",
              fromId: { in: codeScope.fileIds },
              toId: { in: codeScope.fileIds },
            }
          : {
              repoId: { in: repoIds },
              type: "IMPORTS",
              OR: [{ fromId: { in: fileIds } }, { toId: { in: fileIds } }],
            },
        select: { fromId: true, toId: true },
        take: 5000,
      })
    : [];

  return rankDocs(docs, question, { currentId: current?.id, edges: edgeRows.map((e) => [e.fromId, e.toId]), limit: opts.limit ?? 5 }).map((r, i) => ({
    ...meta.get(r.doc.id)!, n: i + 1, text: r.doc.body.slice(0, 2500), score: Math.round(r.score * 100) / 100,
  }));
}