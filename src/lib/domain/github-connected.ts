import { db } from "../db";

// True when the organisation has its own GitHub credentials: a GitHub App installation or its own saved PAT.
// The server-wide GITHUB_TOKEN env var is a deployment credential, not a tenant connection, so it never counts.
export async function isOrgGithubConnected(orgId: string): Promise<boolean> {
  const org = await db.organisation.findUnique({ where: { id: orgId }, select: { githubInstallationId: true, githubTokenEnc: true } });
  return Boolean(org?.githubInstallationId || org?.githubTokenEnc);
}