import type { Prisma, PrismaClient } from "@prisma/client";
import { can } from "@/lib/rbac";

type Client = PrismaClient | Prisma.TransactionClient;

// "learner": the assignment is the caller's own (progress is recorded).
// "preview": read-only view for staff who manage paths, or for the mentor assigned to this learner.
// "not_found": anything else, including other orgs, so existence is never revealed.
export type LessonAccess = "learner" | "preview" | "not_found";

export async function lessonAccess(
  client: Client,
  me: { id: string; orgId: string; role: string },
  assignmentId: string,
): Promise<LessonAccess> {
  const a = await client.assignment.findFirst({
    where: { id: assignmentId, orgId: me.orgId },
    select: { userId: true, mentorId: true },
  });
  if (!a) return "not_found";
  if (a.userId === me.id) return "learner";
  if (can(me.role, "paths:manage")) return "preview";
  if (me.role === "MENTOR" && a.mentorId === me.id) return "preview";
  return "not_found";
}
