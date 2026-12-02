import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "bw-chunked-"));
  await fs.cp(path.join(__dirname, "../../../scripts/fixtures"), root, { recursive: true });
  await write(".gitignore", "ignored/\n");
  await write("ignored/skip.ts", "export const skipped = true;\n");
  await write("blob.txt", "binary\u0000data");
  await write("svc/math.ts", "export function add(a: number, b: number) {\n  return a + b;\n}\nexport class Base {\n  run() {\n    return 1;\n  }\n}\n");
  await write("svc/service.ts", 'import { add, Base } from "./math";\nexport class Service extends Base {\n  total(xs: number[]) {\n    return xs.reduce((s, x) => add(s, x), 0);\n  }\n}\nexport function make() {\n  return new Service();\n}\n');
  await write("svc/main.ts", 'import { make } from "./service";\nconst token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";\nexport function main() {\n  return make().total([1, 2]) + token.length;\n}\n');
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
    expect(cp.phase).toBe("graph");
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