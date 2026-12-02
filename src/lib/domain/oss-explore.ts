// OSS mode read path for the landing list and the public explorer (docs/plans/2026-12-02-v2-plan-revised.md
// section 5). Only SYSTEM-org PUBLIC_SHARED repos are ever returned; team repos stay behind graphAccess.
import type { DbClient } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";
import { SYSTEM_ORG_SLUG, canReadPublicRepo } from "@/lib/domain/oss";

export type PublicRepoListItem = { id: string; name: string; location: string; description: string };
export const MAX_LANDING_REPOS = 100;

// Shared public repos that finished indexing, by name. Empty when the flag is off or no SYSTEM org exists yet.
export async function listIndexedPublicRepos(client: DbClient): Promise<PublicRepoListItem[]> {
  if (!isOssModeEnabled()) return [];
  const system = await client.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG }, select: { id: true, kind: true } });
  if (!system || system.kind !== "SYSTEM") return [];
  const rows = await client.repository.findMany({
    where: { orgId: system.id, visibility: "PUBLIC_SHARED", syncStatus: "HEALTHY" },
    orderBy: { name: "asc" },
    take: MAX_LANDING_REPOS,
    select: { id: true, name: true, location: true, summary: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, location: r.location, description: r.summary.trim() }));
}

export type PublicRepoView = { id: string; name: string; location: string; commit: string | null };

// The repo behind /oss/[repoId]/explore and its API routes, or null (flag off, signed out, not a shared repo).
export async function readablePublicRepo(
  client: DbClient,
  user: { id: string; status: string } | null,
  repoId: string,
): Promise<PublicRepoView | null> {
  if (!repoId || !(await canReadPublicRepo(client, user, repoId))) return null;
  const r = await client.repository.findUniqueOrThrow({ where: { id: repoId }, select: { id: true, name: true, location: true, lastSyncedSha: true } });
  return { id: r.id, name: r.name, location: r.location, commit: r.lastSyncedSha };
}
