// A GitHub repository location is "owner/name". It ends up inside api.github.com / codeload URLs, so it is
// validated on input and again right before it is interpolated into a URL.
const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function parseGithubRepo(location: string): { owner: string; repo: string } | null {
  if (typeof location !== "string" || location.length > 200) return null;
  const parts = location.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) return null;
  if (/^\.+$/.test(owner) || /^\.+$/.test(repo)) return null; // "." and ".." are path traversal, not names
  return { owner, repo };
}

// "owner/name" with each segment percent-encoded, safe to put after ".../repos/". Null when invalid.
export function githubRepoPath(location: string): string | null {
  const parsed = parseGithubRepo(location);
  return parsed ? `${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}` : null;
}
