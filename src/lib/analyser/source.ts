import fs from "fs/promises";
import os from "os";
import path from "path";
import { Readable } from "stream";
import { pipeline as streamPipeline } from "stream/promises";
import * as tar from "tar";
import { IGNORED_DIRS } from "./filter";
import { fetchWithRetry, rateLimitHint } from "../github-fetch";
import { githubRepoPath } from "../github-repo";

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

  const res = await fetchWithRetry(`${process.env.GITHUB_CODELOAD_BASE ?? "https://codeload.github.com"}/${repoPath}/tar.gz/${encodeURIComponent(branch)}`, { headers });
  if (!res.ok || !res.body) throw new Error(rateLimitHint(res) ?? `GitHub download failed (${res.status}). Check owner/name, branch and access permissions.${authToken ? "" : " No GitHub access is connected for this organisation: install the GitHub App or save a token, then retry."}`);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "brainwhite-"));
  await streamPipeline(Readable.fromWeb(res.body as never), tar.x({ cwd: dir, strip: 1 }));

  let sha: string | null = null;
  try {
    const c = await fetchWithRetry(`${process.env.GITHUB_API_BASE ?? "https://api.github.com"}/repos/${repoPath}/commits/${encodeURIComponent(branch)}`, { headers });
    if (c.ok) sha = (await c.json()).sha;
  } catch {}
  return { root: dir, files: await walk(dir), sha, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}
