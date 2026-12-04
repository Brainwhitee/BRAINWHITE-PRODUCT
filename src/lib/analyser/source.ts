import fs from "fs/promises";
import os from "os";
import path from "path";
import { Readable } from "stream";
import { pipeline as streamPipeline } from "stream/promises";
import * as tar from "tar";
import { IGNORED_DIRS } from "./filter";
import { fetchWithRetry, rateLimitHint } from "../github-fetch";
import { repoImportLimits, type RepoImportLimits } from "../config";
import { githubRepoPath } from "../github-repo";
import { SYNC_ERROR_TEXT } from "./sync-error";

export type SourceFile = { path: string; size: number; abs: string };
export type LoadedSource = { root: string; files: SourceFile[]; sha: string | null; cleanup: () => Promise<void> };

async function walk(root: string, rel = "", out: SourceFile[] = []): Promise<SourceFile[]> {
  for (const e of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name)) await walk(root, r, out);
    } else if (e.isFile()) {
      const abs = path.join(root, r);
      out.push({ path: r.replace(/\\/g, "/"), size: (await fs.stat(abs)).size, abs });
    }
  }
  return out;
}

export async function loadSource(
  source: string,
  location: string,
  branch: string,
  token?: string | null
): Promise<LoadedSource> {
  if (source === "local") {
    // Reading arbitrary server paths is only acceptable for local development.
    if (process.env.ALLOW_LOCAL_REPOS !== "true") throw new Error("Local folder sources are disabled (set ALLOW_LOCAL_REPOS=true for dev)");
    const root = path.resolve(location);
    await fs.access(root);
    return { root, files: await walk(root), sha: null, cleanup: async () => {} };
  }

  // GitHub public repo (or private with GitHub App installation token / custom PAT) via tarball download
  const repoPath = githubRepoPath(location);
  if (!repoPath) throw new Error("GitHub source must look like owner/name");
  const authToken = token;
  const headers: Record<string, string> = { "User-Agent": "brainwhite" };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const limits = repoImportLimits();
  const apiBase = process.env.GITHUB_API_BASE ?? "https://api.github.com";

  // 1. Cheap refusal before any download, when GitHub tells us the size (public repo, or a token with access)
  const reportedBytes = await githubRepoBytes(`${apiBase}/repos/${repoPath}`, headers);
  if (reportedBytes !== null && reportedBytes > limits.maxRepoBytes) throw new RepoTooLargeError("github-size");

  const res = await fetchWithRetry(`${process.env.GITHUB_CODELOAD_BASE ?? "https://codeload.github.com"}/${repoPath}/tar.gz/${encodeURIComponent(branch)}`, { headers });
  if (!res.ok || !res.body) throw new Error(rateLimitHint(res) ?? `GitHub download failed (${res.status}). Check owner/name, branch and access permissions.${authToken ? "" : " No GitHub access is connected for this organisation: install the GitHub App or save a token, then retry."}`);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "brainwhite-"));
  const cleanup = () => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  try {
    // 2. Hard caps while extracting (the reported size can be missing or wrong, and gzip can hide a bomb)
    await extractWithCaps(Readable.fromWeb(res.body as never), dir, limits);

    let sha: string | null = null;
    try {
      const c = await fetchWithRetry(`${apiBase}/repos/${repoPath}/commits/${encodeURIComponent(branch)}`, { headers });
      if (c.ok) sha = (await c.json()).sha;
    } catch {
      sha = null; // optional: the pipeline falls back to a content hash
    }
    return { root: dir, files: await walk(dir), sha, cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

// Fixed, user-safe text stored on the SyncRun. The reason stays on the error object for callers and tests.
export const REPO_TOO_LARGE_TEXT = SYNC_ERROR_TEXT.tooLarge;
export type TooLargeReason = "github-size" | "extract-bytes" | "entries";
export class RepoTooLargeError extends Error {
  readonly code = "REPO_TOO_LARGE";
  constructor(readonly reason: TooLargeReason) {
    super(REPO_TOO_LARGE_TEXT);
    this.name = "RepoTooLargeError";
  }
}

// GitHub reports `size` in KB. Null when it cannot be read (private without access, network error, odd payload):
// the extraction caps still apply in that case.
async function githubRepoBytes(url: string, headers: Record<string, string>): Promise<number | null> {
  const res = await fetchWithRetry(url, { headers }).catch(() => null);
  if (!res?.ok) return null;
  const body: unknown = await res.json().catch(() => null);
  const kb = typeof body === "object" && body !== null ? (body as { size?: unknown }).size : undefined;
  return typeof kb === "number" && Number.isFinite(kb) && kb >= 0 ? kb * 1024 : null;
}

// Extracts a .tar.gz stream into dir. Every entry header is checked BEFORE its body is written: the declared sizes are
// what lands on disk, so counting them bounds disk use even for a decompression bomb. Over a cap, the download and the
// extraction are aborted and RepoTooLargeError is thrown; the caller removes dir.
export async function extractWithCaps(body: Readable, dir: string, limits: Pick<RepoImportLimits, "maxExtractBytes" | "maxEntries">): Promise<void> {
  let entries = 0;
  let bytes = 0;
  let exceeded: TooLargeReason | null = null;
  const abort = new AbortController();
  const extractor = tar.x({
    cwd: dir,
    strip: 1,
    filter: (_p, entry) => {
      if (exceeded) return false;
      entries++;
      bytes += entry.size ?? 0;
      if (entries > limits.maxEntries) exceeded = "entries";
      else if (bytes > limits.maxExtractBytes) exceeded = "extract-bytes";
      if (!exceeded) return true;
      abort.abort();
      return false;
    },
  });
  try {
    await streamPipeline(body, extractor, { signal: abort.signal });
  } catch (e) {
    if (!exceeded) throw e;
  }
  if (exceeded) throw new RepoTooLargeError(exceeded);
}
