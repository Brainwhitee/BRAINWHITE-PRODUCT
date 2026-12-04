"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { getUser, requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { appUrl } from "@/lib/config";
import { assignmentProgress } from "@/lib/domain/assign";
import { MENTOR_ROLES, orgMentorOrNull } from "@/lib/domain/org-refs";
import { notify, sendEmail } from "@/lib/mailer";
import { rateLimitDb } from "@/lib/rate-limit";

export type AskMentorResult = { ok: true; mentorName: string } | { ok: false; error: string };

const askMentorSchema = z.object({
  assignmentId: z.string().min(1).max(64),
  itemId: z.string().min(1).max(64),
  question: z.string().trim().min(1).max(2000),
});

// "use server" modules may only export async functions, so this stays module-private.
const NO_MENTOR_MESSAGE = "No mentor is assigned yet. Ask your manager.";
const ASK_MENTOR_LIMIT = 10;
const ASK_MENTOR_WINDOW_MS = 60 * 60 * 1000;

// Learner escalates a question from the workspace chat to the mentor on their own assignment.
export async function askMentor(input: unknown): Promise<AskMentorResult> {
  const me = await getUser();
  if (!me) return { ok: false, error: "Your session has ended. Sign in again." };
  const p = askMentorSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Write a question of up to 2000 characters." };
  const { assignmentId, itemId, question } = p.data;

  // Only the candidate on this assignment, in their own org, may ask; the item must belong to the assigned path.
  const a = await db.assignment.findFirst({ where: { id: assignmentId, orgId: me.orgId, userId: me.id } });
  if (!a) return { ok: false, error: "This learning path was not found." };
  const item = await db.pathItem.findFirst({ where: { id: itemId, section: { pathId: a.pathId } }, select: { id: true, title: true } });
  if (!item) return { ok: false, error: "This lesson was not found." };

  const mentor = a.mentorId
    ? await db.user.findFirst({
        where: { id: a.mentorId, orgId: me.orgId, status: "ACTIVE", role: { in: [...MENTOR_ROLES] } },
        select: { id: true, name: true, email: true },
      })
    : null;
  if (!mentor) return { ok: false, error: NO_MENTOR_MESSAGE };

  const limited = await rateLimitDb(`ask-mentor:user:${me.id}`, ASK_MENTOR_LIMIT, ASK_MENTOR_WINDOW_MS);
  if (!limited.ok) return { ok: false, error: "You have sent several questions to your mentor this hour. Please wait before sending another." };

  const link = `${appUrl()}/learn/${a.id}/${item.id}`;
  const body = `${me.name} asked about "${item.title}":\n\n${question}\n\nOpen the lesson: ${link}`;
  await notify(mentor.id, "Question from your mentee", body);
  await sendEmail(me.orgId, mentor.email, `${me.name} has a question about "${item.title}"`, body);
  await audit(me.orgId, me.id, "mentor.asked", `${a.id}:${item.id}`);
  return { ok: true, mentorName: mentor.name };
}

export async function markComplete(fd: FormData) {
  const me = await requireUser();
  const a = await db.assignment.findFirst({ where: { id: String(fd.get("assignmentId")), userId: me.id, orgId: me.orgId } });
  const itemId = String(fd.get("itemId"));
  const nextId = String(fd.get("nextId") || "");
  if (!a) return;
  const done = await db.progressEvent.findFirst({ where: { assignmentId: a.id, itemId, type: "COMPLETED" } });
  if (!done) await db.progressEvent.create({ data: { assignmentId: a.id, userId: me.id, itemId, type: "COMPLETED" } });

  const p = await assignmentProgress(a.id);
  if (p.total > 0 && p.completed === p.total && a.status === "ACTIVE") {
    await db.assignment.update({ where: { id: a.id }, data: { status: "COMPLETED" } });
    const mentor = await orgMentorOrNull(a.orgId, a.mentorId);
    if (mentor) await notify(mentor.id, "Learning path completed", `${me.name} finished all mandatory items.`);
  }
  revalidatePath(`/learn/${a.id}`);
  redirect(nextId ? `/learn/${a.id}/${nextId}` : "/learn/next");
}