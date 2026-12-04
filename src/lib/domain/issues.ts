import { db } from "../db";
import { getOrgGithubToken } from "./github-app";
import { githubRepoPath } from "../github-repo";

export type CreateIssueResult =
  | { ok: true; number: number; url: string }
  | { ok: false; reason: "no_repository" | "not_github_repo" | "not_connected" | "github_error"; error: string };

// Creates a real GitHub issue. It never invents an issue number: when GitHub is not connected or the
// request fails, nothing is returned that could be stored or shown to a candidate as "Closes #N".
export async function createIssueForTask(orgId: string, repoId: string | null, title: string, body: string): Promise<CreateIssueResult> {
  const repo = repoId ? await db.repository.findFirst({ where: { id: repoId, orgId } }) : null;
  if (!repo) return { ok: false, reason: "no_repository", error: "Choose a repository to create a GitHub issue, or untick the option." };
  if (repo.source !== "github") return { ok: false, reason: "not_github_repo", error: "GitHub issues can only be created for repositories connected from GitHub." };
  const token = await getOrgGithubToken(orgId);
  if (!token) return { ok: false, reason: "not_connected", error: "GitHub is not connected. Connect GitHub in Settings, or untick the option to create the task without an issue." };
  const repoPath = githubRepoPath(repo.location);
  if (!repoPath) return { ok: false, reason: "not_github_repo", error: "The repository location is not valid. Reconnect it using owner/name." };

  try {
    const r = await fetch(`https://api.github.com/repos/${repoPath}/issues`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "brainwhite", Accept: "application/vnd.github+json" },
      body: JSON.stringify({ title, body, labels: ["onboarding"] }),
    });
    if (r.ok) {
      const d = (await r.json()) as { number?: unknown; html_url?: unknown };
      if (typeof d.number === "number" && Number.isSafeInteger(d.number) && typeof d.html_url === "string") {
        return { ok: true, number: d.number, url: d.html_url };
      }
      console.error("[issues] GitHub returned an unexpected issue payload");
    } else {
      console.error(`[issues] GitHub issue creation failed with status ${r.status}`);
    }
  } catch (err) {
    console.error("[issues] GitHub issue creation request failed:", err instanceof Error ? err.message : "unknown error");
  }
  return { ok: false, reason: "github_error", error: "GitHub did not create the issue. Nothing was saved. Try again, or untick the option to create the task without an issue." };
}

export async function assignIssue(
  orgIdOrRepoLocation: string,
  issueNumberOrRepoLocation?: string | number,
  loginOrIssueNumber?: string | number,
  maybeLogin?: string
) {
  let token: string | null = null;
  let repoLocation: string;
  let issueNumber: number;
  let login: string;

  if (typeof maybeLogin === "string") {
    token = await getOrgGithubToken(orgIdOrRepoLocation);
    repoLocation = issueNumberOrRepoLocation as string;
    issueNumber = loginOrIssueNumber as number;
    login = maybeLogin;
  } else {
    token = process.env.GITHUB_TOKEN ?? null;
    repoLocation = orgIdOrRepoLocation;
    issueNumber = issueNumberOrRepoLocation as number;
    login = loginOrIssueNumber as string;
  }

  const repoPath = githubRepoPath(repoLocation);
  if (!token || !repoPath || !Number.isSafeInteger(issueNumber) || issueNumber < 1) return;
  await fetch(`https://api.github.com/repos/${repoPath}/issues/${issueNumber}/assignees`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "brainwhite", Accept: "application/vnd.github+json" },
    body: JSON.stringify({ assignees: [login] }),
  }).catch(() => {});
}

// Accepts only https://github.com/<owner>/<repo>/issues/<n> (optionally followed by / ? or #). The returned
// `url` is rebuilt from the parsed parts, so callers store a canonical link and never the raw user string.
export function parseIssueUrl(url: string) {
  const m = url.trim().match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)(?:[/?#].*)?$/);
  if (!m || /^\.+$/.test(m[1]) || /^\.+$/.test(m[2])) return null;
  const number = Number(m[3]);
  if (!Number.isSafeInteger(number)) return null;
  return { repo: `${m[1]}/${m[2]}`, number, url: `https://github.com/${m[1]}/${m[2]}/issues/${number}` };
}
