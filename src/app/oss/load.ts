import { db } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";
import { canReadPublicRepo } from "@/lib/domain/oss";
import {
  ContributionError, hasDevcontainer, listStarterIssues, parseRepoLocation, type ContributionUser, type StarterIssue,
} from "@/lib/domain/contributions";

// Data for /oss/[repoId], or null when the page must be a 404 (flag off, signed out, repo not a shared public repo).
export async function loadOssRepoPage(me: ContributionUser | null, repoId: string) {
  if (!isOssModeEnabled() || !me || !(await canReadPublicRepo(db, me, repoId))) return null;
  const repo = await db.repository.findUniqueOrThrow({ where: { id: repoId }, select: { location: true } });
  const loc = parseRepoLocation(repo.location);
  if (!loc) return null;

  const contributions = await db.contribution.findMany({ where: { userId: me.id, repoId }, orderBy: { updatedAt: "desc" }, take: 20 });
  let issues: StarterIssue[] = [];
  let issuesError: string | null = null;
  try {
    issues = await listStarterIssues(db, me, repoId);
  } catch (e) {
    if (!(e instanceof ContributionError)) throw e;
    issuesError = e.message;
  }
  const devcontainer = contributions.length > 0 ? await hasDevcontainer(loc.owner, loc.name, me) : null;
  return { ...loc, contributions, issues, issuesError, devcontainer };
}
