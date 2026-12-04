// Repository import caps, exercised through the real loadSource / syncRepository code paths. Only GitHub HTTP is
// replaced, by a local server that GITHUB_API_BASE / GITHUB_CODELOAD_BASE point at.
import fs from "fs";
import fsp from "fs/promises";
import http from "http";
import os from "os";
import path from "path";
import zlib from "zlib";
import * as tar from "tar";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDb } from "tests/setup";
import { loadSource, RepoTooLargeError, REPO_TOO_LARGE_TEXT } from "./source";
import { syncRepository } from "./pipeline";
import { repoImportLimits } from "../config";

const ENV_KEYS = ["GITHUB_API_BASE", "GITHUB_CODELOAD_BASE", "TMPDIR", "TMP", "TEMP", "REPO_IMPORT_MAX_REPO_MB", "REPO_IMPORT_MAX_EXTRACT_MB", "REPO_IMPORT_MAX_ENTRIES", "REPO_IMPORT_MAX_FILES"];
// No real AI provider or GitHub token is used: the pipeline then takes its heuristic path and sends no auth header.
const NO_NETWORK_KEYS = ["NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY", "GITHUB_TOKEN"];
ENV_KEYS.push(...NO_NETWORK_KEYS);
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const realTmp = os.tmpdir();

// What the mock GitHub answers, set per test
let repoSizeKb: number | null = 10;
let tarball: Buffer = Buffer.alloc(0);
let tarballHits = 0;
let server: http.Server;
let fixtureRoot: string;
let extractRoot: string; // os.tmpdir() during each test, so leftover extraction folders are visible

async function makeTarball(files: Record<string, string | Buffer>): Promise<Buffer> {
  const base = await fsp.mkdtemp(path.join(fixtureRoot, "src-"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(base, "repo-main", rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, body);
  }
  const chunks: Buffer[] = [];
  for await (const c of tar.c({ gzip: true, cwd: base, portable: true }, ["repo-main"])) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

beforeAll(async () => {
  fixtureRoot = await fsp.mkdtemp(path.join(realTmp, "bw-cap-fixtures-"));
  server = http.createServer((req, res) => {
    const p = new URL(req.url ?? "/", "http://x").pathname;
    if (p === "/repos/acme/svc") {
      if (repoSizeKb === null) return void ((res.statusCode = 404), res.end());
      return void res.end(JSON.stringify({ size: repoSizeKb }));
    }
    if (p === "/repos/acme/svc/commits/main") return void res.end(JSON.stringify({ sha: "c0ffee" }));
    if (p === "/acme/svc/tar.gz/main") {
      tarballHits++;
      return void res.end(tarball);
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await fsp.rm(fixtureRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.GITHUB_API_BASE = base;
  process.env.GITHUB_CODELOAD_BASE = base;
  extractRoot = await fsp.mkdtemp(path.join(realTmp, "bw-cap-extract-"));
  process.env.TMPDIR = process.env.TMP = process.env.TEMP = extractRoot;
  for (const k of NO_NETWORK_KEYS) delete process.env[k];
  repoSizeKb = 10;
  tarballHits = 0;
});

afterEach(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await fsp.rm(extractRoot, { recursive: true, force: true });
});

async function expectTooLarge(reason: string) {
  const err = await loadSource("github", "acme/svc", "main").then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(RepoTooLargeError);
  expect((err as RepoTooLargeError).reason).toBe(reason);
  expect((err as Error).message).toBe(REPO_TOO_LARGE_TEXT);
  expect(fs.readdirSync(extractRoot)).toEqual([]); // the extraction folder was removed
}

describe("loadSource size caps", () => {
  it("imports a normal small repository", async () => {
    tarball = await makeTarball({ "src/a.ts": "export const a = 1;\n", "README.md": "# svc\n" });
    const src = await loadSource("github", "acme/svc", "main");
    expect(src.files.map((f) => f.path).sort()).toEqual(["README.md", "src/a.ts"]);
    expect(src.sha).toBe("c0ffee");
    expect(fs.readFileSync(path.join(src.root, "src/a.ts"), "utf8")).toContain("export const a");
    await src.cleanup();
    expect(fs.readdirSync(extractRoot)).toEqual([]);
  });

  it("refuses before downloading when GitHub reports a size over the cap", async () => {
    process.env.REPO_IMPORT_MAX_REPO_MB = "1";
    repoSizeKb = 2048;
    tarball = await makeTarball({ "a.ts": "x" });
    await expectTooLarge("github-size");
    expect(tarballHits).toBe(0);
  });

  it("still downloads when the size cannot be read (private repo without metadata access)", async () => {
    repoSizeKb = null;
    tarball = await makeTarball({ "a.ts": "export {};\n" });
    const src = await loadSource("github", "acme/svc", "main");
    expect(src.files.map((f) => f.path)).toEqual(["a.ts"]);
    await src.cleanup();
  });

  it("aborts when the uncompressed bytes exceed the cap (gzip bomb)", async () => {
    process.env.REPO_IMPORT_MAX_EXTRACT_MB = "1";
    tarball = await makeTarball({ "a.ts": "export {};\n", "zeros.txt": Buffer.alloc(3 * 1024 * 1024) });
    expect(tarball.length).toBeLessThan(64 * 1024); // small download, big on disk
    await expectTooLarge("extract-bytes");
  });

  it("aborts on an entry that declares a huge size before writing it", async () => {
    const header = new tar.Header({ path: "repo-main/huge.bin", type: "File", size: 10 * 1024 ** 3, mode: 0o644, mtime: new Date(0) });
    header.encode();
    tarball = zlib.gzipSync(Buffer.concat([header.block!, Buffer.alloc(512)]));
    await expectTooLarge("extract-bytes");
  });

  it("aborts when the archive has more entries than the cap", async () => {
    process.env.REPO_IMPORT_MAX_ENTRIES = "5";
    tarball = await makeTarball(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}.ts`, "x"])));
    await expectTooLarge("entries");
  });

  it("rejects an invalid limit instead of ignoring it", () => {
    process.env.REPO_IMPORT_MAX_ENTRIES = "lots";
    expect(() => repoImportLimits()).toThrow(/REPO_IMPORT_MAX_ENTRIES/);
    process.env.REPO_IMPORT_MAX_ENTRIES = "";
    expect(repoImportLimits().maxEntries).toBe(20_000);
  });
});

describe("syncRepository with import caps", () => {
  const tag = Math.random().toString(36).slice(2, 10);
  const orgIds: string[] = [];
  afterEach(async () => {
    await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
  });

  async function makeRepo(name: string) {
    const org = await testDb.organisation.create({ data: { name: `Caps ${name}`, slug: `caps-${tag}-${name}` } });
    orgIds.push(org.id);
    const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
    return testDb.repository.create({ data: { orgId: org.id, projectId: project.id, source: "github", location: "acme/svc", branch: "main", name: "svc" } });
  }

  it("fails the SyncRun with the fixed too-large text", async () => {
    process.env.REPO_IMPORT_MAX_REPO_MB = "1";
    repoSizeKb = 5000;
    const repo = await makeRepo("big");
    const runId = await syncRepository(repo.id);
    const run = await testDb.syncRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("FAILED");
    expect(run.error).toBe(REPO_TOO_LARGE_TEXT);
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("FAILED");
    expect(await testDb.file.count({ where: { repoId: repo.id } })).toBe(0);
  });

  it("indexes at most REPO_IMPORT_MAX_FILES files and records a partial index", async () => {
    process.env.REPO_IMPORT_MAX_FILES = "2";
    tarball = await makeTarball({ "a.ts": "export const a = 1;\n", "b.ts": "export const b = 2;\n", "c.ts": "export const c = 3;\n" });
    const repo = await makeRepo("partial");
    const runId = await syncRepository(repo.id);
    const run = await testDb.syncRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("SUCCESS");
    expect(run.progress).toContain("Partial index: 2 of 3 files indexed (limit 2).");
    expect(run.filesSkipped).toBe(1);
    const files = await testDb.file.findMany({ where: { repoId: repo.id }, select: { path: true }, orderBy: { path: "asc" } });
    expect(files.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
    expect(fs.readdirSync(extractRoot)).toEqual([]);
  });
});
