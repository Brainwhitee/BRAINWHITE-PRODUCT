import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { syncRepository } from "./pipeline";
import { loadSource } from "./source";
import { runImportSlice, startImportRun, type ImportCheckpoint, type SliceDeps } from "./chunked-import";

// Real test database and a local fixture repository: no network, no LLM, no GitHub token.
for (const k of ["GITHUB_TOKEN", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GROK_API_KEY", "GROQ_API_KEY", "NV_API_KEY", "NVIDIA_API_KEY", "XAI_API_KEY"]) vi.stubEnv(k, "");
vi.stubEnv("ALLOW_LOCAL_REPOS", "true");
// The real local loader, with a settable commit sha (local folders have none) to test a branch that moves mid-import.
let commitSha: string | null = null;
vi.mock("./source", async (orig) => {
  const real = await orig<typeof import("./source")>();
  return { ...real, loadSource: vi.fn(async (...a: Parameters<typeof real.loadSource>) => ({ ...(await real.loadSource(...a)), sha: commitSha })) };
});

let root: string;
let orgId: string;
let projectId: string;
const repoIds: string[] = [];
const write = async (rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), text);
};

// Every test gets a fresh copy of the fixture repository (tests edit it to simulate pushes).
beforeEach(async () => {
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = await fs.mkdtemp(path.join(os.tmpdir(), "bw-chunked-"));
  await fs.cp(path.join(__dirname, "../../../scripts/fixtures"), root, { recursive: true });
  await write(".gitignore", "ignored/\n");
  await write("ignored/skip.ts", "export const skipped = true;\n");
  await write("blob.txt", "binary\u0000data");
  await write("svc/math.ts", "export function add(a: number, b: number) {\n  return a + b;\n}\nexport class Base {\n  run() {\n    return 1;\n  }\n}\n");
  await write("svc/service.ts", 'import { add, Base } from "./math";\nexport class Service extends Base {\n  total(xs: number[]) {\n    return xs.reduce((s, x) => add(s, x), 0);\n  }\n}\nexport function make() {\n  return new Service();\n}\n');
  await write("svc/main.ts", 'import { make } from "./service";\nconst token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";\nexport function main() {\n  return make().total([1, 2]) + token.length;\n}\n');
});
beforeAll(async () => {
  const org = await testDb.organisation.create({ data: { name: "Chunked", slug: `chunked-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } });
  orgId = org.id;
  projectId = (await testDb.project.create({ data: { orgId, name: "P" } })).id;
});
afterAll(async () => {
  await testDb.graphEdge.deleteMany({ where: { repoId: { in: repoIds } } }); // no FK to the repo
  await testDb.organisation.delete({ where: { id: orgId } });
  await fs.rm(root, { recursive: true, force: true });
});

async function newRepo() {
  const repo = await testDb.repository.create({ data: { orgId, projectId, name: "fixture", source: "local", location: root, branch: "main" } });
  repoIds.push(repo.id);
  return repo.id;
}

/** Runs the file phase to its end, `steps` steps per invocation. `crashOn` = save calls (1-based) that throw. */
async function importFiles(repoId: string, opts: { steps?: number; crashOn?: number[] } = {}) {
  let cp: ImportCheckpoint = await testDb.$transaction((tx) => startImportRun(tx, repoId));
  let invocations = 0;
  let saves = 0;
  while (cp.phase === "files") {
    if (++invocations > 500) throw new Error("file phase does not finish");
    expect((await testDb.syncRun.findUniqueOrThrow({ where: { id: cp.runId } })).status).toBe("RUNNING");
    let left = opts.steps ?? Infinity;
    const deps: SliceDeps = {
      save: async () => {
        if (opts.crashOn?.includes(++saves)) throw new Error("simulated crash");
      },
      hasTime: () => --left > 0,
      batch: { files: 3 },
    };
    try {
      cp = await runImportSlice(repoId, cp, deps);
    } catch (e) {
      if (!(e instanceof Error) || e.message !== "simulated crash") throw e; // nothing of the crashed step committed
    }
  }
  return { cp, invocations };
}

async function fileRows(repoId: string) {
  const files = await testDb.file.findMany({ where: { repoId } });
  const run = await testDb.syncRun.findFirstOrThrow({ where: { repoId }, orderBy: { startedAt: "desc" } });
  return {
    files: files.map((f) => JSON.stringify({ p: f.path, l: f.language, h: f.contentHash, n: f.lineCount, r: f.redactions, c: f.content, d: f.deletedAt })).sort(),
    counts: { seen: run.filesSeen, skipped: run.filesSkipped, redacted: run.secretsRedacted },
  };
}

describe("chunked full import: file phase", () => {
  it("stores the same files as a single-run sync over many tiny invocations, for a first import and a re-sync", async () => {
    const legacy = await newRepo();
    const tiny = await newRepo();
    await syncRepository(legacy);
    const first = await importFiles(tiny, { steps: 1 });
    expect(first.invocations).toBeGreaterThan(10);
    expect(first.cp).toMatchObject({ phase: "graph", after: null });
    expect(first.cp.sha).toBe((await testDb.repository.findUniqueOrThrow({ where: { id: legacy } })).lastSyncedSha);
    const a = await fileRows(tiny);
    expect(a).toEqual(await fileRows(legacy));
    expect(a.files.some((f) => f.includes('"p":"ignored/') || f.includes('"p":"blob.txt"'))).toBe(false); // .gitignore and binary
    expect(a.counts.redacted).toBeGreaterThan(0);
    expect(a.files.join("")).not.toContain("ghp_abcdefghij");
    expect((await testDb.syncRun.findUniqueOrThrow({ where: { id: first.cp.runId } })).status).toBe("RUNNING");

    await fs.rm(path.join(root, "svc/math.ts"));
    await write("svc/service.ts", "export const changed = 1;\n");
    await write("svc/extra.ts", "export const added = 2;\n");
    await syncRepository(legacy);
    await importFiles(tiny, { steps: 1 });
    const b = await fileRows(tiny);
    expect(b.files.some((f) => f.includes('"p":"svc/math.ts"'))).toBe(false);
    expect(b).toEqual(await fileRows(legacy));
  });

  it("resumes after crashes inside batches without duplicate or missing files", async () => {
    const ref = await newRepo();
    const crashed = await newRepo();
    await importFiles(ref);
    const { cp } = await importFiles(crashed, { steps: 2, crashOn: [1, 4, 5, 9] });
    expect(cp.phase).not.toBe("files");
    expect(await fileRows(crashed)).toEqual(await fileRows(ref));
    expect(await testDb.syncRun.count({ where: { repoId: crashed } })).toBe(1);
  });

  it("starts the file phase over when the branch moved between invocations", async () => {
    const legacy = await newRepo();
    const tiny = await newRepo();
    commitSha = "aaa";
    let cp: ImportCheckpoint = await testDb.$transaction((tx) => startImportRun(tx, tiny));
    cp = await runImportSlice(tiny, cp, { save: async () => {}, hasTime: () => false, batch: { files: 3 } });
    expect(cp).toMatchObject({ phase: "files", srcSha: "aaa", after: "ignored/skip.ts" });
    commitSha = "bbb";
    await write(".gitignore", "ignored/\n# moved\n"); // a file the first batch already stored
    while (cp.phase === "files") cp = await runImportSlice(tiny, cp, { save: async () => {}, hasTime: () => false, batch: { files: 3 } });
    expect(cp).toMatchObject({ srcSha: "bbb", sha: "bbb" });
    expect(vi.mocked(loadSource).mock.calls.length).toBeGreaterThan(2);
    await syncRepository(legacy);
    expect(await fileRows(tiny)).toEqual(await fileRows(legacy));
    commitSha = null;
  });
});

/** Drives a chunked import to the end. `steps` = steps per invocation (default: unlimited, one invocation). */
async function importChunked(repoId: string, opts: { steps?: number } = {}) {
  let cp: ImportCheckpoint = await testDb.$transaction((tx) => startImportRun(tx, repoId));
  let invocations = 0;
  while (cp.phase !== "done") {
    if (++invocations > 500) throw new Error("import does not finish");
    let left = opts.steps ?? Infinity;
    cp = await runImportSlice(repoId, cp, { save: async () => {}, hasTime: () => --left > 0, batch: { files: 3, index: 2 } });
  }
  return { invocations };
}
async function snapshot(repoId: string, withModuleSummaries = true) {
  const files = await testDb.file.findMany({ where: { repoId }, include: { module: true, symbols: true } });
  const modules = await testDb.module.findMany({ where: { repoId } });
  const chunks = await testDb.chunk.findMany({ where: { repoId }, include: { module: true } });
  const edges = await testDb.graphEdge.findMany({ where: { repoId } });
  const repo = await testDb.repository.findUniqueOrThrow({ where: { id: repoId } });
  const run = await testDb.syncRun.findFirstOrThrow({ where: { repoId }, orderBy: { startedAt: "desc" } });
  const keyOf = new Map<string, string>();
  for (const f of files) {
    keyOf.set(f.id, `file:${f.path}`);
    for (const s of f.symbols) keyOf.set(s.id, `sym:${f.path}#${s.kind}#${s.name}#${s.startLine}`);
  }
  for (const m of modules) keyOf.set(m.id, `mod:${m.path}`);
  const sorted = <T,>(xs: T[]) => xs.map((x) => JSON.stringify(x)).sort();
  return {
    files: sorted(files.map((f) => ({ p: f.path, l: f.language, h: f.contentHash, n: f.lineCount, r: f.redactions, c: f.content, d: f.deletedAt, m: f.module?.path }))),
    symbols: sorted(files.flatMap((f) => f.symbols.map((s) => ({ f: f.path, k: s.kind, n: s.name, sg: s.signature, d: s.doc, a: s.startLine, b: s.endLine })))),
    modules: sorted(modules.map((m) => ({ p: m.path, n: m.name, ...(withModuleSummaries ? { s: m.summary, d: m.description } : {}) }))),
    chunks: sorted(chunks.map((c) => ({ f: c.filePath, t: c.title, a: c.startLine, b: c.endLine, e: c.estMinutes, d: c.difficulty, s: c.summary, h: c.contentHash, sha: c.sha, st: c.status, m: c.module.path }))),
    edges: sorted(edges.map((e) => ({ t: e.type, fk: e.fromKind, tk: e.toKind, c: e.confidence, w: e.weight, f: keyOf.get(e.fromId), to: keyOf.get(e.toId) }))),
    repo: { s: repo.syncStatus, sha: repo.lastSyncedSha, sum: withModuleSummaries ? repo.summary : "", l: repo.languages, g: repo.graphCoverage },
    run: { s: run.status, sha: run.sha, seen: run.filesSeen, parsed: run.filesParsed, skipped: run.filesSkipped, red: run.secretsRedacted, ai: run.summariesGenerated, p: run.progress, ir: run.importsResolved, iu: run.importsUnresolved, e: run.error },
  };
}

describe("chunked full import", () => {
  it("over many tiny invocations writes the same rows as a single-run sync, for a first import and a re-sync", async () => {
    const legacy = await newRepo();
    const tiny = await newRepo();
    const single = await newRepo();
    await syncRepository(legacy);
    const t1 = await importChunked(tiny, { steps: 1 });
    expect((await importChunked(single)).invocations).toBe(1);
    expect(t1.invocations).toBeGreaterThan(20);

    const a = await snapshot(tiny);
    expect(a.edges.some((e) => e.includes('"t":"EXTENDS"'))).toBe(true); // the fixture exercises symbol edges
    expect(a.run.s).toBe("SUCCESS");
    expect(a.run.red).toBeGreaterThan(0);
    expect(a.files.join("")).not.toContain("ghp_abcdefghij");
    expect(a.files.some((f) => f.includes('"p":"ignored/') || f.includes('"p":"blob.txt"'))).toBe(false); // .gitignore and binary
    expect(await snapshot(single)).toEqual(a);
    // Module summaries list a module's first files, which the single-run sync reads in no fixed order.
    expect(await snapshot(legacy, false)).toEqual(await snapshot(tiny, false));

    await fs.rm(path.join(root, "svc/math.ts"));
    await write("svc/service.ts", 'export class Service {\n  total() {\n    return 2;\n  }\n}\nexport function make() {\n  return new Service();\n}\n');
    await write("svc/extra.ts", 'import { make } from "./service";\nexport const made = make();\n');
    await syncRepository(legacy);
    await importChunked(tiny, { steps: 1 });
    await importChunked(single);
    const b = await snapshot(tiny);
    expect(b.files.some((f) => f.includes('"p":"svc/math.ts"'))).toBe(false);
    expect(b.chunks.some((c) => c.includes('"st":"UPDATED"'))).toBe(true);
    expect(await snapshot(single)).toEqual(b);
    expect(await snapshot(legacy, false)).toEqual(await snapshot(tiny, false));
    for (const id of [tiny, single]) {
      expect((await testDb.syncRun.findMany({ where: { repoId: id } })).map((r) => r.status)).toEqual(["SUCCESS", "SUCCESS"]);
    }
  });

  it("keeps the run RUNNING between invocations and resumes after crashes without duplicate rows", async () => {
    const ref = await newRepo();
    const crashed = await newRepo();
    await importChunked(ref);

    // Crash once in every kind of step. A crash throws inside the step transaction, so nothing of that step commits.
    const steps: string[] = [];
    let stored: ImportCheckpoint = await testDb.$transaction((tx) => startImportRun(tx, crashed));
    // Labels are the phase of the checkpoint being saved: "graph" = last file step, "index" #1 = graph step, "done" = finish step.
    const crashOn = new Set(["files#2", "graph#1", "index#1", "index#4", "finish#1", "done#1"]);
    const seen = new Map<string, number>();
    let crashes = 0;
    for (let i = 0; stored.phase !== "done"; i++) {
      if (i > 500) throw new Error("import does not finish");
      const run = await testDb.syncRun.findUniqueOrThrow({ where: { id: stored.runId } });
      expect(run.status).toBe("RUNNING");
      expect((await testDb.repository.findUniqueOrThrow({ where: { id: crashed } })).syncStatus).toBe("RUNNING");
      let next = stored;
      try {
        next = await runImportSlice(crashed, stored, {
          save: async (_tx, cp) => {
            steps.push(cp.phase);
            const n = (seen.get(cp.phase) ?? 0) + 1;
            seen.set(cp.phase, n);
            if (crashOn.has(`${cp.phase}#${n}`)) throw new Error("simulated crash");
          },
          hasTime: () => false,
          batch: { files: 3, index: 2 },
        });
      } catch (e) {
        if (!(e instanceof Error) || e.message !== "simulated crash") throw e;
        crashes++;
      }
      stored = next; // a crashed invocation committed nothing, so the previous checkpoint is still the latest
    }
    expect(steps.filter((p) => p === "files").length).toBeGreaterThan(2);
    expect(crashes).toBe(crashOn.size);
    const a = await snapshot(crashed);
    expect(a).toEqual(await snapshot(ref));
    const edges = await testDb.graphEdge.findMany({ where: { repoId: crashed } });
    expect(new Set(edges.map((e) => `${e.fromId}|${e.toId}|${e.type}`)).size).toBe(edges.length);
    expect(await testDb.syncRun.count({ where: { repoId: crashed } })).toBe(1);
  });
});
