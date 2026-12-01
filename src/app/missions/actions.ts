"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { archiveMission, createMission, publishMission, reviseMission, updateMissionDraft } from "@/lib/domain/missions";
import type { FormState } from "../actions";

const text = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? String(fd.get(k)) : "");

// Turns the editor's form fields into the domain input. Validation itself happens in the domain module (zod).
function missionInputFromForm(fd: FormData): { ok: true; input: unknown } | { ok: false; error: string } {
  let criteria: unknown = [];
  try {
    criteria = JSON.parse(text(fd, "criteria") || "[]");
  } catch {
    return { ok: false, error: "The rubric could not be read. Reload the page and try again" };
  }
  return {
    ok: true,
    input: {
      title: text(fd, "title"),
      repoId: text(fd, "repoId"),
      pathId: text(fd, "pathId") || null,
      mentorId: text(fd, "mentorId"),
      taskTitle: text(fd, "taskTitle"),
      taskDescription: text(fd, "taskDescription"),
      taskAcceptance: text(fd, "taskAcceptance").split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
      criteria,
    },
  };
}

// Create (no id) or update a draft (id). Session, role and org are checked here; the domain module checks them again.
export async function saveMission(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("missions:manage");
  const form = missionInputFromForm(fd);
  if (!form.ok) return { error: form.error };
  const id = text(fd, "id");
  if (id) {
    const r = await updateMissionDraft(db, me, id, form.input);
    if (!r.ok) return { error: r.message };
    await audit(me.orgId, me.id, "mission.updated", id);
    revalidatePath("/missions");
    revalidatePath(`/missions/${id}`);
    return { success: true, message: "Draft saved" };
  }
  const r = await createMission(db, me, form.input);
  if (!r.ok) return { error: r.message };
  await audit(me.orgId, me.id, "mission.created", r.value.id);
  revalidatePath("/missions");
  redirect(`/missions/${r.value.id}`);
}

// Publish, archive or start a new version of a mission. One action, three explicit intents.
export async function missionLifecycle(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("missions:manage");
  const id = text(fd, "id");
  const intent = text(fd, "intent");
  if (!id) return { error: "Mission not found" };
  if (intent === "publish") {
    const r = await publishMission(db, me, id);
    if (!r.ok) return { error: r.message };
    await audit(me.orgId, me.id, "mission.published", `${id}:v${r.value.version}:${r.value.sourceSha}`);
    revalidatePath("/missions");
    revalidatePath(`/missions/${id}`);
    return { success: true, message: `Published version ${r.value.version}, pinned to commit ${r.value.sourceSha?.slice(0, 7)}` };
  }
  if (intent === "archive") {
    const r = await archiveMission(db, me, id);
    if (!r.ok) return { error: r.message };
    await audit(me.orgId, me.id, "mission.archived", `${id}:v${r.value.version}`);
    revalidatePath("/missions");
    revalidatePath(`/missions/${id}`);
    return { success: true, message: "Archived" };
  }
  if (intent === "revise") {
    const r = await reviseMission(db, me, id);
    if (!r.ok) return { error: r.message };
    await audit(me.orgId, me.id, "mission.revised", `${r.value.id}:v${r.value.version}:from:${id}`);
    revalidatePath("/missions");
    redirect(`/missions/${r.value.id}`);
  }
  return { error: "Unknown action" };
}