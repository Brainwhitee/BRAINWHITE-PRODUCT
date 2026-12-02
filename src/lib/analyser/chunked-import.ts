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

/** Runs steps until the phase is done or deps.hasTime() says stop. Returns the last committed checkpoint. */
export async function runImportSlice(repoId: string, start: ImportCheckpoint, deps: SliceDeps): Promise<ImportCheckpoint> {
  const repo = await db.repository.findUniqueOrThrow({ where: { id: repoId } });
  const batch = { ...DEFAULT_BATCH, ...deps.batch };
  let source: Source | null = null;
  let cp = start;
  const commit = (next: ImportCheckpoint, work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
    db.$transaction(async (tx) => {
      await deps.save(tx, next); // first: locks the owner's row, so a stale execution blocks here and then fails
      await work(tx);
    }, TX).then(() => (cp = next));
  try {
    // This change implements the file phase; the slice stops when the checkpoint reaches the graph phase.
    for (let first = true; cp.phase === "files" && (first || deps.hasTime()); first = false) {
      await filesStep(repo, (source ??= await openSource(repo)), cp, batch.files, commit);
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
