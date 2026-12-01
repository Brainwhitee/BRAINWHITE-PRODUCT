import { db } from "../db";
import { getOrgGithubToken } from "./github-app";
import { githubRepoPath } from "../github-repo";

// Creates a GitHub issue when GitHub App / custom PAT / GITHUB_TOKEN + a github-sourced repo exist;
// otherwise a local placeholder number so the rest of the flow (linking, auto-status) still works in dev (ADM-10).
export async function createIssueForTask(orgId: string, repoId: string | null, title: string, body: string) {
  const repo = repoId ? await db.repository.findFirst({ where: { id: repoId, orgId } }) : null;
  const token = await getOrgGithubToken(orgId);
  const repoPath = repo?.source === "github" ? githubRepoPath(repo.location) : null;
  if (repoPath && token) {
    const r = await fetch(`https://api.github.com/repos/${repoPath}/issues`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "brainwhite", Accept: "application/vnd.github+json" },
      body: JSON.stringify({ title, body, labels: ["onboarding"] }),
    });
    if (r.ok) {
      const d = await r.json();
      return { number: d.number as number, url: d.html_url as string, real: true };
    }
  }
  const max = await db.task.aggregate({ where: { orgId }, _max: { issueNumber: true } });
  return { number: (max._max.issueNumber ?? 100) + 1, url: null as string | null, real: false };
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
