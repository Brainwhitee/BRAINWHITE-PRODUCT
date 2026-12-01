import { Prisma } from "@prisma/client";
import { type DbClient } from "../db";
import { can } from "../rbac";

export type DisconnectResult = { ok: true } | { ok: false; error: "forbidden" | "not_found" | "has_missions"; message: string };

export const REPO_HAS_MISSIONS_MESSAGE =
  "This repository has missions. Archive and remove its missions before disconnecting it, so published versions that learners work on are not lost";

// Disconnecting deletes the repository and everything that cascades from it. Missions reference the repository
// with ON DELETE RESTRICT, so a repository with any mission (draft, published or archived) cannot be deleted.
export async function disconnectRepository(client: DbClient, me: { orgId: string; role: string }, repoId: string): Promise<DisconnectResult> {
  if (!can(me.role, "codebase:manage")) return { ok: false, error: "forbidden", message: "You do not have permission to disconnect repositories" };
  const repo = await client.repository.findFirst({ where: { id: repoId, orgId: me.orgId }, select: { id: true } });
  if (!repo) return { ok: false, error: "not_found", message: "Repository not found" };
  if ((await client.mission.count({ where: { orgId: me.orgId, repoId } })) > 0) return { ok: false, error: "has_missions", message: REPO_HAS_MISSIONS_MESSAGE };
  try {
    await client.repository.deleteMany({ where: { id: repoId, orgId: me.orgId } });
  } catch (e) {
    // A mission was created between the count and the delete: the foreign key refuses the delete.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") return { ok: false, error: "has_missions", message: REPO_HAS_MISSIONS_MESSAGE };
    throw e;
  }
  return { ok: true };
}
