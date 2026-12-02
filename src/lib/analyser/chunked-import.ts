// Resumable full import: the full sync of pipeline.ts split into steps that each commit in one transaction together with
// a checkpoint, so an invocation can stop between any two steps (time budget, crash, deploy) and a later one resumes.
// Steps: (1) files: download, filter, redact and store File rows with their content, in path-ordered batches;
// (2) graph: modules, File.moduleId, IMPORTS and DEPENDS_ON edges; (3) index: symbols, chunks and symbol edges, in
// batches; (4) finish: module and repo summaries, HEALTHY. Phases 2-4 read file contents from the database, so the
// source is only downloaded again when the file phase itself spans invocations (there is no durable disk on Vercel).
// Parsing is CPU-only and is redone from the stored contents in each invocation that needs it: modules and symbol edges
// depend on every file's imports and references, and the schema has no place to keep those between invocations.
import fs from "fs/promises";
import { createHash } from "crypto";
import { z } from "zod";
import type { Prisma, Repository as Repo } from "@prisma/client";
import { db } from "../db";
import { getOrgGithubToken } from "../domain/github-app";
import { loadSource, type LoadedSource } from "./source";
import { languageOf, makeFilter } from "./filter";
import { redactSecrets } from "./secrets";
import { isParsable, parseSource, type ParseResult } from "./parse";
import { moduleNameFor } from "./modules";
import { assignModules, type FileGraph } from "./cluster";
import { createResolver, emptyImportStats } from "./resolve-ts";
import { buildSymbolEdges, withSymbolIds, CALL_EDGE_LANGS, type SymbolWithId } from "./edges";
import { buildChunks } from "./chunk";
import { heuristicChunk, llmEnabled, newStats, summariseRollup, buildConceptualModuleSummary } from "./summarise";
import { callAi } from "../ai";

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");
// One ordering for every cursor comparison (UTF-16 code units, never the database collation).
const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const TX = { timeout: 120_000, maxWait: 15_000 };
const DEFAULT_BATCH = { files: 200, index: 50 };

export const importCheckpointSchema = z.object({
  runId: z.string().min(1).max(200),
  phase: z.enum(["files", "graph", "index", "finish", "done"]),
  after: z.string().max(4096).nullable(), // last file path completed in the current batched phase
  srcSha: z.string().max(100).nullable(), // commit of the download the file phase started from
  sha: z.string().max(100).nullable(), // indexed sha, set when the file phase is done
  seen: z.number().int().min(0),
  skipped: z.number().int().min(0),
  redacted: z.number().int().min(0),
});
export type ImportCheckpoint = z.infer<typeof importCheckpointSchema>;

export type SliceDeps = {
  /** Persists the checkpoint inside the step's transaction. Must throw when this execution no longer owns the import. */
  save: (tx: Prisma.TransactionClient, cp: ImportCheckpoint) => Promise<void>;
  /** Asked before every step after the first (one step always runs, so each invocation makes progress). */
  hasTime: () => boolean;
  batch?: Partial<typeof DEFAULT_BATCH>;
};

/** Opens a SyncRun for a full import and returns its first checkpoint. Call inside the transaction that saves it. */
export async function startImportRun(tx: Prisma.TransactionClient, repoId: string): Promise<ImportCheckpoint> {
  const run = await tx.syncRun.create({ data: { repoId, progress: "Fetching repository source" } });
  await tx.repository.update({ where: { id: repoId }, data: { syncStatus: "RUNNING" } });
  return { runId: run.id, phase: "files", after: null, srcSha: null, sha: null, seen: 0, skipped: 0, redacted: 0 };
}

type Source = { src: LoadedSource; filter: ReturnType<typeof makeFilter>; files: LoadedSource["files"]; existing: { id: string; path: string; contentHash: string; redactions: number; deletedAt: Date | null }[] };
type Analysis = Awaited<ReturnType<typeof analyse>>;

/** Runs steps until the import is done or deps.hasTime() says stop. Returns the last committed checkpoint. */
export async function runImportSlice(repoId: string, start: ImportCheckpoint, deps: SliceDeps): Promise<ImportCheckpoint> {
  const repo = await db.repository.findUniqueOrThrow({ where: { id: repoId } });
  const batch = { ...DEFAULT_BATCH, ...deps.batch };
  let source: Source | null = null;
  let analysis: Analysis | null = null;
  let cp = start;
  const commit = (next: ImportCheckpoint, work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
    db.$transaction(async (tx) => {
      await deps.save(tx, next); // first: locks the owner's row, so a stale execution blocks here and then fails
      await work(tx);
    }, TX).then(() => (cp = next));
  try {
    for (let first = true; cp.phase !== "done" && (first || deps.hasTime()); first = false) {
      if (cp.phase === "files") await filesStep(repo, (source ??= await openSource(repo)), cp, batch.files, commit);
      else if (cp.phase === "graph") await graphStep(repo, (analysis ??= await analyse(repoId)), cp, commit);
      else if (cp.phase === "index") await indexStep(repo, (analysis ??= await analyse(repoId)), cp, batch.index, commit);
      else await finishStep(repo, (analysis ??= await analyse(repoId)), cp, commit);
    }
  } finally {
    await source?.src.cleanup();
  }
  return cp;
}
type Commit = (next: ImportCheckpoint, work: (tx: Prisma.TransactionClient) => Promise<unknown>) => Promise<unknown>;

async function openSource(repo: Repo): Promise<Source> {
  const token = repo.source === "local" ? null : await getOrgGithubToken(repo.orgId);
  const src = await loadSource(repo.source, repo.location, repo.branch, token);
  try {
    const readText = async (p: string) => fs.readFile(`${src.root}/${p}`, "utf8").catch(() => "");
    const filter = makeFilter(await readText(".gitignore"), `${await readText(".brainwhiteignore")}\n${repo.customIgnore}`);
    const existing = await db.file.findMany({ where: { repoId: repo.id }, select: { id: true, path: true, contentHash: true, redactions: true, deletedAt: true } });
    return { src, filter, files: [...src.files].sort((a, b) => byPath(a.path, b.path)), existing };
  } catch (e) {
    await src.cleanup();
    throw e;
  }
}

// One batch of files in path order. Rows whose path falls in the batch's path range but that the batch did not keep
// are deleted, so after the last batch the table holds exactly the imported files.
async function filesStep(repo: Repo, s: Source, start: ImportCheckpoint, size: number, commit: Commit) {
  let cp = start;
  // The branch moved since the file phase started: start the phase over so all files come from one commit.
  if (cp.srcSha && s.src.sha && s.src.sha !== cp.srcSha) cp = { ...cp, after: null, seen: 0, skipped: 0, redacted: 0 };
  cp = { ...cp, srcSha: cp.srcSha && cp.after !== null ? cp.srcSha : s.src.sha };
  const lo = cp.after;
  const inRange = (p: string, hi: string | null) => (lo === null || byPath(p, lo) > 0) && (hi === null || byPath(p, hi) <= 0);
  const rest = s.files.filter((f) => lo === null || byPath(f.path, lo) > 0);
  const prev = new Map(s.existing.map((e) => [e.path, e]));

  if (rest.length === 0) {
    const stale = s.existing.filter((e) => inRange(e.path, null)).map((e) => e.id);
    const staleSet = new Set(stale);
    const kept = (await db.file.findMany({ where: { repoId: repo.id }, select: { id: true, path: true, contentHash: true } })).filter((f) => !staleSet.has(f.id));
    const sha = s.src.sha ?? sha1(kept.map((f) => f.path + f.contentHash).sort().join(""));
    const next = { ...cp, phase: "graph" as const, after: null, sha, seen: s.src.files.length };
    return commit(next, async (tx) => {
      if (stale.length) await tx.file.deleteMany({ where: { repoId: repo.id, id: { in: stale } } });
      await tx.syncRun.update({ where: { id: cp.runId }, data: { progress: `Analyzing ${kept.length} files`, filesSeen: next.seen, filesSkipped: next.skipped, secretsRedacted: next.redacted } });
    });
  }

  const files = rest.slice(0, size);
  const hi = files[files.length - 1].path;
  let skipped = 0;
  let redacted = 0;
  const rows: { path: string; language: string; content: string; contentHash: string; lineCount: number; redactions: number }[] = [];
  for (const f of files) {
    if (s.filter(f.path, f.size)) {
      skipped++;
      continue;
    }
    const raw = await fs.readFile(f.abs, "utf8").catch(() => "");
    if (!raw || raw.includes("\u0000")) {
      skipped++;
      continue;
    }
    const r = redactSecrets(raw);
    redacted += r.count;
    rows.push({ path: f.path, language: languageOf(f.path), content: r.text, contentHash: sha1(r.text), lineCount: r.text.split("\n").length, redactions: r.count });
  }
  const keep = new Set(rows.map((r) => r.path));
  const stale = s.existing.filter((e) => inRange(e.path, hi) && !keep.has(e.path)).map((e) => e.id);
  const changed = rows.filter((r) => {
    const p = prev.get(r.path);
    return !p || p.contentHash !== r.contentHash || p.redactions !== r.redactions || p.deletedAt !== null;
  });
  const done = s.files.length - rest.length + files.length;
  const next = { ...cp, after: hi, skipped: cp.skipped + skipped, redacted: cp.redacted + redacted };
  await commit(next, async (tx) => {
    const fresh = changed.filter((r) => !prev.has(r.path));
    if (fresh.length) await tx.file.createMany({ data: fresh.map((r) => ({ repoId: repo.id, ...r })) });
    for (const r of changed) if (prev.has(r.path)) await tx.file.update({ where: { id: prev.get(r.path)!.id }, data: { ...r, deletedAt: null } });
    if (stale.length) await tx.file.deleteMany({ where: { repoId: repo.id, id: { in: stale } } });
    await tx.syncRun.update({ where: { id: cp.runId }, data: { progress: `Reading files ${done}/${s.files.length}` } });
  });
}

// Everything derived from the stored file contents. Deterministic: the same rows always give the same result.
async function analyse(repoId: string) {
  const files: { id: string; path: string; language: string; content: string }[] = [];
  for (let cursor: string | undefined; ; ) {
    const page = await db.file.findMany({ where: { repoId, ...(cursor ? { id: { gt: cursor } } : {}) }, orderBy: { id: "asc" }, take: 1000, select: { id: true, path: true, language: true, content: true } });
    files.push(...page);
    if (page.length < 1000) break;
    cursor = page[page.length - 1].id;
  }
  files.sort((a, b) => byPath(a.path, b.path));
  const parsed = new Map<string, ParseResult | null>();
  let filesParsed = 0;
  for (const f of files) {
    let res: ParseResult | null = null;
    if (isParsable(f.language)) {
      try {
        res = await parseSource(f.language, f.content);
        if (res) filesParsed++;
      } catch {
        res = null; // unparsable file: indexed without symbols, like the single-run sync
      }
    }
    parsed.set(f.path, res);
  }
  const content = new Map(files.map((f) => [f.path, f.content]));
  const paths = new Set(files.map((f) => f.path));
  const resolve = createResolver(paths, (p) => content.get(p));
  const importStats = emptyImportStats();
  const fileGraph: FileGraph = new Map();
  for (const f of files)
    for (const spec of parsed.get(f.path)?.imports ?? []) {
      const r = resolve(f.path, spec, f.language);
      importStats[r.kind]++;
      if (r.kind !== "internal" || r.target === f.path) continue;
      if (!fileGraph.has(f.path)) fileGraph.set(f.path, new Set());
      fileGraph.get(f.path)!.add(r.target);
    }
  const symIds = new Map<string, SymbolWithId[]>(files.map((f) => [f.path, withSymbolIds(repoId, f.path, parsed.get(f.path)?.symbols ?? [])]));
  const modPathOf = assignModules([...paths], fileGraph);
  return { files, parsed, filesParsed, resolve, importStats, fileGraph, symIds, modPathOf, modPaths: [...new Set(modPathOf.values())] };
}

async function graphStep(repo: Repo, a: Analysis, cp: ImportCheckpoint, commit: Commit) {
  const repoId = repo.id;
  const fileIds = new Map(a.files.map((f) => [f.path, f.id]));
  const chunkPaths = await db.chunk.findMany({ where: { repoId }, select: { filePath: true }, distinct: ["filePath"] });
  const goneChunkPaths = chunkPaths.map((c) => c.filePath).filter((p) => !fileIds.has(p));
  await commit({ ...cp, phase: "index", after: null }, async (tx) => {
    const modIds = new Map<string, string>();
    for (const mp of a.modPaths) {
      const m = await tx.module.upsert({ where: { repoId_path: { repoId, path: mp } }, update: { name: moduleNameFor(mp) }, create: { repoId, path: mp, name: moduleNameFor(mp) } });
      modIds.set(mp, m.id);
    }
    await tx.module.deleteMany({ where: { repoId, path: { notIn: a.modPaths } } });
    const byModule = new Map<string, string[]>();
    for (const f of a.files) {
      const m = modIds.get(a.modPathOf.get(f.path)!)!;
      byModule.set(m, [...(byModule.get(m) ?? []), f.id]);
    }
    for (const [moduleId, ids] of byModule)
      for (let i = 0; i < ids.length; i += 1000) await tx.file.updateMany({ where: { repoId, id: { in: ids.slice(i, i + 1000) } }, data: { moduleId } });
    for (let i = 0; i < goneChunkPaths.length; i += 1000) await tx.chunk.deleteMany({ where: { repoId, filePath: { in: goneChunkPaths.slice(i, i + 1000) } } });

    await tx.graphEdge.deleteMany({ where: { repoId } });
    const edges: Prisma.GraphEdgeCreateManyInput[] = [];
    const modEdges = new Set<string>();
    for (const [from, tos] of a.fileGraph)
      for (const to of tos) {
        const fromId = fileIds.get(from);
        const toId = fileIds.get(to);
        if (fromId && toId) edges.push({ repoId, fromId, toId, type: "IMPORTS", fromKind: "file", toKind: "file" });
        const x = modIds.get(a.modPathOf.get(from)!);
        const y = modIds.get(a.modPathOf.get(to)!);
        if (x && y && x !== y) modEdges.add(`${x}|${y}`);
      }
    for (const k of modEdges) {
      const [fromId, toId] = k.split("|");
      edges.push({ repoId, fromId, toId, type: "DEPENDS_ON", fromKind: "module", toKind: "module" });
    }
    for (let i = 0; i < edges.length; i += 2000) await tx.graphEdge.createMany({ data: edges.slice(i, i + 2000) });
    await tx.syncRun.update({ where: { id: cp.runId }, data: { progress: "Linking symbols (calls, references)" } });
  });
}

// One batch of files: replace their symbols, chunks and outgoing symbol edges (all edges were cleared by the graph step,
// and a batch commits atomically with its checkpoint, so a retried batch never inserts twice).
async function indexStep(repo: Repo, a: Analysis, cp: ImportCheckpoint, size: number, commit: Commit) {
  const repoId = repo.id;
  const rest = a.files.filter((f) => cp.after === null || byPath(f.path, cp.after) > 0);
  const files = rest.slice(0, size);
  const last = rest.length <= size;
  const next: ImportCheckpoint = last ? { ...cp, phase: "finish", after: null } : { ...cp, after: files[files.length - 1].path };
  if (files.length === 0) return commit(next, async () => {});

  const modIds = new Map((await db.module.findMany({ where: { repoId }, select: { id: true, path: true } })).map((m) => [m.path, m.id]));
  const inBatch = new Set(files.map((f) => f.path));
  const chunks: Prisma.ChunkCreateManyInput[] = [];
  for (const f of files) {
    const syms = a.parsed.get(f.path)?.symbols ?? [];
    const lines = f.content.split("\n");
    for (const d of buildChunks(repoId, f.path, f.content, syms)) {
      const inside = syms.filter((s) => s.startLine >= d.startLine && s.endLine <= d.endLine);
      const doc = inside.find((s) => s.doc)?.doc ?? "";
      const summary = heuristicChunk(f.path, d.title, doc, inside.map((s) => s.kind), d.endLine - d.startLine + 1, f.language, inside, lines.slice(d.startLine - 1, d.endLine).join("\n"));
      chunks.push({
        id: d.id, moduleId: modIds.get(a.modPathOf.get(f.path)!)!, repoId, title: d.title, filePath: f.path, startLine: d.startLine, endLine: d.endLine,
        estMinutes: d.estMinutes, difficulty: d.difficulty, contentHash: d.contentHash, summary, status: "ACTIVE", sha: cp.sha,
      });
    }
  }
  const prev = new Map((await db.chunk.findMany({ where: { repoId, filePath: { in: [...inBatch] } }, select: { id: true, contentHash: true, status: true, moduleId: true, title: true, startLine: true, endLine: true } })).map((c) => [c.id, c]));
  const moved = chunks.filter((c) => {
    const p = prev.get(c.id);
    return !!p && (p.contentHash !== c.contentHash || p.moduleId !== c.moduleId || p.title !== c.title || p.startLine !== c.startLine || p.endLine !== c.endLine);
  });
  const facts = a.files.map((f) => ({ path: f.path, lang: f.language, fileId: f.id, symbols: a.symIds.get(f.path) ?? [], refs: inBatch.has(f.path) ? a.parsed.get(f.path)?.refs : undefined }));
  const symEdges = buildSymbolEdges(facts, a.resolve).map((e) => ({ repoId, ...e }));
  const done = a.files.length - rest.length + files.length;

  await commit(next, async (tx) => {
    const ids = files.map((f) => f.id);
    await tx.symbol.deleteMany({ where: { fileId: { in: ids } } });
    const symbols = files.flatMap((f) => (a.symIds.get(f.path) ?? []).map((s) => ({ id: s.id, fileId: f.id, kind: s.kind, name: s.name, signature: s.signature, doc: s.doc, startLine: s.startLine, endLine: s.endLine })));
    if (symbols.length) await tx.symbol.createMany({ data: symbols });
    await tx.chunk.deleteMany({ where: { repoId, filePath: { in: [...inBatch] }, id: { notIn: chunks.map((c) => c.id) } } });
    const fresh = chunks.filter((c) => !prev.has(c.id));
    if (fresh.length) await tx.chunk.createMany({ data: fresh, skipDuplicates: true });
    for (const c of moved) {
      const p = prev.get(c.id)!;
      await tx.chunk.update({
        where: { id: c.id },
        data: {
          moduleId: c.moduleId, title: c.title, startLine: c.startLine, endLine: c.endLine, estMinutes: c.estMinutes, difficulty: c.difficulty,
          contentHash: c.contentHash, summary: c.summary, sha: c.sha, status: p.contentHash !== c.contentHash ? "UPDATED" : p.status,
        },
      });
    }
    for (let i = 0; i < symEdges.length; i += 2000) await tx.graphEdge.createMany({ data: symEdges.slice(i, i + 2000) });
    await tx.syncRun.update({ where: { id: cp.runId }, data: { progress: `Parsed ${done}/${a.files.length} files`, filesParsed: a.filesParsed } });
  });
}

async function finishStep(repo: Repo, a: Analysis, cp: ImportCheckpoint, commit: Commit) {
  const repoId = repo.id;
  const stats = newStats();
  const modules = await db.module.findMany({ where: { repoId }, include: { files: { select: { path: true }, orderBy: { path: "asc" } } } });
  const summaries = new Map<string, string>();
  for (const m of modules) {
    const topFiles = m.files.slice(0, 5).map((f) => f.path.split("/").pop()).join(", ");
    summaries.set(m.id, buildConceptualModuleSummary(m.name, m.path, m.files.length, topFiles));
  }
  const modSummaries = [...summaries.values()];
  const aiSummaries = new Map<string, string>();
  if (llmEnabled()) {
    for (const m of modules.slice(0, 3)) {
      try {
        const res = await callAi({
          task: "summary",
          messages: [
            { role: "system", content: "Explain this module's architectural role and problem solved to a new engineer in 2 concise sentences." },
            { role: "user", content: `Module: ${m.name}\nPath: ${m.path}\nFiles: ${m.files.slice(0, 8).map((f) => f.path).join(", ")}` },
          ],
          maxTokens: 140,
          timeoutMs: 6000,
        });
        if (res.text) {
          stats.calls++;
          aiSummaries.set(m.id, res.text);
        }
      } catch {
        // the heuristic module summary stays, as in the single-run sync
      }
    }
  }
  const langCount: Record<string, number> = {};
  for (const f of a.files) langCount[f.language] = (langCount[f.language] ?? 0) + 1;
  let repoSummary = `${repo.name}: Architecture spanning ${modules.length} modules (${a.modPaths.slice(0, 5).join(", ")}) across ${a.files.length} indexed files.`;
  if (llmEnabled()) repoSummary = await summariseRollup({ kind: "repo", name: repo.name, parts: modSummaries, heuristic: repoSummary }, stats);
  const s = a.importStats;

  await commit({ ...cp, phase: "done" }, async (tx) => {
    for (const [id, summary] of summaries) await tx.module.update({ where: { id }, data: { summary: aiSummaries.get(id) ?? summary, description: summary.split("—")[0].trim() } });
    await tx.repository.update({
      where: { id: repoId },
      data: { syncStatus: "HEALTHY", lastSyncedSha: cp.sha, lastSyncedAt: new Date(), summary: repoSummary, languages: JSON.stringify(langCount), graphCoverage: JSON.stringify({ callEdges: CALL_EDGE_LANGS }) },
    });
    await tx.syncRun.update({
      where: { id: cp.runId },
      data: {
        status: "SUCCESS", finishedAt: new Date(), sha: cp.sha, filesParsed: a.filesParsed, summariesGenerated: stats.calls, importsResolved: s.internal, importsUnresolved: s.unresolved,
        progress: `Done. Imports: ${s.internal} internal resolved, ${s.unresolved} unresolved, ${s.external} external`,
      },
    });
  });
}
