"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requirePermission, requireUser } from "@/lib/auth";
import { decideEvidence, submitEvidence } from "@/lib/domain/mission-evidence";
import type { FormState } from "../actions";

const text = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? String(fd.get(k)) : "");

// Learner submits evidence for a mission of their own assignment. Ownership, org and the PR repository are checked in the domain.
export async function submitEvidenceAction(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requireUser();
  const assignmentId = text(fd, "assignmentId");
  const r = await submitEvidence(db, me, { assignmentId, missionId: text(fd, "missionId"), prUrl: text(fd, "prUrl"), explanation: text(fd, "explanation") });
  if (!r.ok) return { error: r.message };
  revalidatePath(`/learn/${assignmentId}/evidence`);
  return { success: true, message: `Version ${r.value.version} submitted. Your mentor has been notified.` };
}

// Mentor or manager decides. One hidden criterionId per rubric row; "met:<id>" checkbox and "note:<id>" text per row.
export async function decideEvidenceAction(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("missions:view");
  const id = text(fd, "evidenceId");
  const criteria = fd.getAll("criterionId").filter((v): v is string => typeof v === "string").slice(0, 15)
    .map((cid) => ({ criterionId: cid, met: fd.get(`met:${cid}`) === "on", note: text(fd, `note:${cid}`) }));
  const r = await decideEvidence(db, me, id, { outcome: text(fd, "outcome"), reason: text(fd, "reason"), criteria });
  if (!r.ok) return { error: r.message };
  revalidatePath(`/missions/reviews/${id}`);
  revalidatePath("/missions/reviews");
  return { success: true, message: r.value.outcome === "ACCEPTED" ? "Accepted. The learner has been notified." : "Revision requested. The learner has been notified." };
}
