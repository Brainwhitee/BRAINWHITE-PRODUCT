import { db, type DbClient } from "../db";

// Org-scoped lookups for ids that arrive from forms. Each returns null when the id is empty, unknown,
// or belongs to another organisation, so callers can return a user-safe error instead of trusting the id.

export const MENTOR_ROLES = ["OWNER", "MANAGER", "MENTOR"] as const;

export async function orgMentorOrNull(orgId: string, id: string | null | undefined, client: DbClient = db) {
  if (!id) return null;
  return client.user.findFirst({
    where: { id, orgId, status: "ACTIVE", role: { in: [...MENTOR_ROLES] } },
    select: { id: true, name: true },
  });
}

// A task reviewer is someone who can review work: same roles as a mentor.
export async function orgReviewerOrNull(orgId: string, id: string | null | undefined, client: DbClient = db) {
  return orgMentorOrNull(orgId, id, client);
}

export async function orgRepoOrNull(orgId: string, id: string | null | undefined, client: DbClient = db) {
  if (!id) return null;
  return client.repository.findFirst({ where: { id, orgId }, select: { id: true, name: true } });
}

// Active users of this organisation among the given ids (null/empty/duplicate ids ignored). Used to pick
// notification and email recipients, so a legacy id that points at another organisation's user, or at a
// deactivated user, never receives this organisation's data. One query for any number of ids.
export async function orgRecipients(orgId: string, ids: Array<string | null | undefined>, client: DbClient = db) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return [];
  return client.user.findMany({
    where: { id: { in: unique }, orgId, status: "ACTIVE" },
    select: { id: true, name: true, email: true },
  });
}
