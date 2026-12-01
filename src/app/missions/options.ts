import { db } from "@/lib/db";
import { MENTOR_ROLES } from "@/lib/domain/org-refs";

// Choices for the mission editor, always scoped to the caller's organisation.
export async function loadEditorOptions(orgId: string) {
  const [repos, mentors, paths] = await Promise.all([
    db.repository.findMany({ where: { orgId }, select: { id: true, name: true, lastSyncedSha: true }, orderBy: { name: "asc" }, take: 200 }),
    db.user.findMany({ where: { orgId, status: "ACTIVE", role: { in: [...MENTOR_ROLES] } }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" }, take: 200 }),
    db.learningPath.findMany({ where: { orgId }, select: { id: true, title: true }, orderBy: { createdAt: "desc" }, take: 200 }),
  ]);
  return {
    repos: repos.map((r) => ({ id: r.id, label: r.lastSyncedSha ? r.name : `${r.name} (not analysed yet)` })),
    mentors: mentors.map((m) => ({ id: m.id, label: `${m.name} (${m.role.toLowerCase()})` })),
    paths: paths.map((p) => ({ id: p.id, label: p.title })),
  };
}
