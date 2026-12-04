import { cache } from "react";
import { z } from "zod";
import { GITHUB_FETCH_TIMEOUT_MS, getInstallationAccessToken, isGitHubAppConfigured } from "./github-app";

// Repositories the org's GitHub App installation can read. Used by the projects page picker and,
// independently, by addRepository to verify the submitted repo server-side (never trust the client list).

export const INSTALLATION_REPO_CAP = 300;
const PER_PAGE = 100;

export type InstallationRepo = { fullName: string; name: string; defaultBranch: string; private: boolean };
export type InstallationReposResult =
  | { ok: true; repos: InstallationRepo[]; truncated: boolean }
  | { ok: false; reason: "not_configured" | "unavailable" };

const pageSchema = z.object({
  total_count: z.number().int().nonnegative(),
  repositories: z.array(
    z.object({
      full_name: z.string(),
      name: z.string(),
      default_branch: z.string().nullish(),
      private: z.boolean(),
    }),
  ),
});

// Same shape the analyser accepts (src/lib/analyser/source.ts).
export const repoFullNameSchema = z
  .string()
  .trim()
  .max(140)
  .regex(/^[\w.-]+\/[\w.-]+$/, "Use owner/name");

export async function listInstallationRepos(installationId: string, cap = INSTALLATION_REPO_CAP): Promise<InstallationReposResult> {
  if (!isGitHubAppConfigured()) return { ok: false, reason: "not_configured" };
  const token = await getInstallationAccessToken(installationId);
  if (!token) return { ok: false, reason: "unavailable" };

  const repos: InstallationRepo[] = [];
  let total = 0;
  try {
    for (let page = 1; repos.length < cap; page++) {
      const res = await fetch(`https://api.github.com/installation/repositories?per_page=${PER_PAGE}&page=${page}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "brainwhite" },
        signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.error(`[github-repos] Listing installation repositories failed (${res.status})`);
        return { ok: false, reason: "unavailable" };
      }
      const data = pageSchema.parse(await res.json());
      total = data.total_count;
      for (const r of data.repositories) {
        repos.push({ fullName: r.full_name, name: r.name, defaultBranch: r.default_branch || "main", private: r.private });
      }
      if (data.repositories.length < PER_PAGE || repos.length >= total) break;
    }
  } catch (err) {
    console.error("[github-repos] Listing installation repositories failed:", err instanceof Error ? err.name : "unknown");
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, repos: repos.slice(0, cap), truncated: Math.max(total, repos.length) > cap };
}

// Deduplicates the GitHub calls within one server render.
export const listInstallationReposCached = cache(listInstallationRepos);

export function findInstallationRepo(repos: InstallationRepo[], fullName: string): InstallationRepo | undefined {
  const wanted = fullName.toLowerCase();
  return repos.find((r) => r.fullName.toLowerCase() === wanted);
}
