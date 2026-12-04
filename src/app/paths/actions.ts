"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { createAssignment } from "@/lib/domain/assign";
import { orgMentorOrNull } from "@/lib/domain/org-refs";
import { markInviteEmailed } from "@/lib/domain/invitations";
import { newToken, sha256 } from "@/lib/crypto";
import { sendEmail } from "@/lib/mailer";
import { appUrl } from "@/lib/config";
import { MAX_UPLOAD_BYTES, StorageError, deleteFile, saveFile } from "@/lib/storage";
import { ALLOWED_EXT, detectHandoutType, extOf } from "@/lib/file-types";
import { sectionNote, suggestPath } from "@/lib/domain/path-suggest";
import { loadSuggestInput } from "@/lib/domain/path-suggest-data";
import type { FormState } from "../actions";

async function ownPath(orgId: string, id: string) {
  const p = await db.learningPath.findFirst({ where: { id, orgId } });
  if (!p) throw new Error("Path not found");
  return p;
}

export async function createPath(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("paths:manage");
  const p = z
    .object({ title: z.string().min(2), description: z.string().optional(), role: z.string().optional(), type: z.enum(["NEW_JOINEE", "NEW_PROJECT"]) })
    .safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Enter a title" };
  const path = await db.learningPath.create({
    data: { orgId: me.orgId, createdBy: me.id, title: p.data.title, description: p.data.description ?? "", role: p.data.role ?? "", type: p.data.type },
  });
  await db.pathSection.create({ data: { pathId: path.id, title: "Week 1", order: 0 } });
  await audit(me.orgId, me.id, "path.created", path.id);
  redirect(`/paths/${path.id}`);
}

// Phase 7: draft a path from the knowledge graph. Always a DRAFT: a manager reviews and edits it before publishing.
export async function createSuggestedPath(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("paths:manage");
  const parsed = z.object({ repoId: z.string().min(1).max(64) }).safeParse({ repoId: fd.get("repoId") });
  if (!parsed.success) return { error: "Choose a repository" };
  const repo = await db.repository.findFirst({ where: { id: parsed.data.repoId, orgId: me.orgId }, select: { id: true, name: true } });
  if (!repo) return { error: "Choose a repository" };
  const s = suggestPath(await loadSuggestInput(repo.id));
  if (s.sections.length === 0) return { error: "Nothing to suggest yet: this repository has no analysed modules with lessons. Run a sync first." };

  const noise = s.skipped.filter((x) => !x.reason.startsWith("less central")).map((x) => x.name);
  const lessCentral = s.skipped.length - noise.length;
  const skipped = s.skipped.length
    ? ` Left out: ${[noise.length ? `${noise.slice(0, 6).join(", ")}${noise.length > 6 ? ` and ${noise.length - 6} more` : ""} (tests, fixtures, docs, scripts or no lessons)` : "", lessCentral ? `${lessCentral} less central module${lessCentral === 1 ? "" : "s"}` : ""].filter(Boolean).join("; ")}.`
    : "";
  const path = await db.learningPath.create({
    data: {
      orgId: me.orgId, createdBy: me.id, title: `Suggested: ${repo.name} onboarding`, type: "NEW_PROJECT",
      description: `Draft generated from the knowledge graph of ${repo.name}: foundations first (modules others build on), most-imported files first, about ${s.totalMinutes} minutes. Review before publishing.${skipped}`,
    },
  });
  let order = 0;
  for (const sec of s.sections) {
    const section = await db.pathSection.create({ data: { pathId: path.id, title: sec.title, order: order++ } });
    let i = 0;
    await db.pathItem.create({
      data: { sectionId: section.id, type: "CONTENT", title: `About ${sec.title}`, body: sectionNote(sec), order: i++ },
    });
    for (const c of sec.chunks) await db.pathItem.create({ data: { sectionId: section.id, type: "CHUNK", refId: c.id, title: c.title, order: i++ } });
  }
  await audit(me.orgId, me.id, "path.suggested", `${path.id}:${repo.id}`);
  redirect(`/paths/${path.id}`);
}

export async function addSection(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  const count = await db.pathSection.count({ where: { pathId: path.id } });
  const title = String(fd.get("title") || `Section ${count + 1}`);
  await db.pathSection.create({ data: { pathId: path.id, title, order: count } });
  revalidatePath(`/paths/${path.id}`);
}

export async function deleteSection(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const s = await db.pathSection.findFirst({ where: { id: String(fd.get("id")), path: { orgId: me.orgId } } });
  if (s) await db.pathSection.delete({ where: { id: s.id } });
  if (s) revalidatePath(`/paths/${s.pathId}`);
}

async function nextOrder(sectionId: string) {
  const last = await db.pathItem.findFirst({ where: { sectionId }, orderBy: { order: "desc" } });
  return (last?.order ?? -1) + 1;
}

export async function addChunkItem(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  const sectionId = String(fd.get("sectionId"));
  const chunk = await db.chunk.findFirst({ where: { id: String(fd.get("chunkId")), module: { repo: { orgId: me.orgId } } } });
  const section = await db.pathSection.findFirst({ where: { id: sectionId, pathId: path.id } });
  if (!chunk || !section) return;
  await db.pathItem.create({
    data: { sectionId, type: "CHUNK", refId: chunk.id, title: chunk.title, order: await nextOrder(sectionId) },
  });
  revalidatePath(`/paths/${path.id}`);
}

// Adding a whole module adds all its chunks in a sensible order (file path, then line)
export async function addModuleItems(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  const sectionId = String(fd.get("sectionId"));
  const section = await db.pathSection.findFirst({ where: { id: sectionId, pathId: path.id } });
  const chunks = await db.chunk.findMany({
    where: { moduleId: String(fd.get("moduleId")), module: { repo: { orgId: me.orgId } } },
    orderBy: [{ filePath: "asc" }, { startLine: "asc" }],
  });
  if (!section) return;
  let order = await nextOrder(sectionId);
  for (const c of chunks)
    await db.pathItem.create({ data: { sectionId, type: "CHUNK", refId: c.id, title: c.title, order: order++ } });
  revalidatePath(`/paths/${path.id}`);
}

export async function addContentItem(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  const sectionId = String(fd.get("sectionId"));
  const title = String(fd.get("title") ?? "").trim();
  if (!title || !(await db.pathSection.findFirst({ where: { id: sectionId, pathId: path.id } }))) return;
  await db.pathItem.create({
    data: { sectionId, type: "CONTENT", title, body: String(fd.get("body") ?? ""), order: await nextOrder(sectionId) },
  });
  revalidatePath(`/paths/${path.id}`);
}

export async function updateItem(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const item = await db.pathItem.findFirst({ where: { id: String(fd.get("id")), section: { path: { orgId: me.orgId } } }, include: { section: true } });
  if (!item) return;
  const dueRaw = String(fd.get("dueDay") ?? "");
  await db.pathItem.update({
    where: { id: item.id },
    data: { mandatory: fd.get("mandatory") === "on", dueDay: dueRaw ? Number(dueRaw) : null },
  });
  revalidatePath(`/paths/${item.section.pathId}`);
}

export async function moveItem(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const item = await db.pathItem.findFirst({ where: { id: String(fd.get("id")), section: { path: { orgId: me.orgId } } }, include: { section: true } });
  if (!item) return;
  const dir = fd.get("dir") === "up" ? -1 : 1;
  const siblings = await db.pathItem.findMany({ where: { sectionId: item.sectionId }, orderBy: { order: "asc" } });
  const i = siblings.findIndex((s) => s.id === item.id);
  const j = i + dir;
  if (j < 0 || j >= siblings.length) return;
  [siblings[i], siblings[j]] = [siblings[j], siblings[i]];
  await Promise.all(siblings.map((s, idx) => db.pathItem.update({ where: { id: s.id }, data: { order: idx } })));
  revalidatePath(`/paths/${item.section.pathId}`);
}

export async function removeItem(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const item = await db.pathItem.findFirst({ where: { id: String(fd.get("id")), section: { path: { orgId: me.orgId } } }, include: { section: true } });
  if (!item) return;
  await db.pathItem.delete({ where: { id: item.id } });
  revalidatePath(`/paths/${item.section.pathId}`);
}

export async function setPublished(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  const publish = fd.get("publish") === "1";
  // editing a published path creates a new version number; existing assignments keep their recorded version
  const hasAssignments = (await db.assignment.count({ where: { pathId: path.id } })) > 0;
  await db.learningPath.update({
    where: { id: path.id },
    data: { status: publish ? "PUBLISHED" : "DRAFT", ...(publish && path.status === "DRAFT" && hasAssignments ? { version: { increment: 1 } } : {}) },
  });
  await audit(me.orgId, me.id, publish ? "path.published" : "path.unpublished", path.id);
  revalidatePath(`/paths/${path.id}`);
}

export async function uploadHandout(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file" };
  const ext = extOf(file.name);
  if (!ALLOWED_EXT.has(ext)) return { error: `Allowed types: ${[...ALLOWED_EXT].join(", ")}` };
  if (file.size > MAX_UPLOAD_BYTES) return { error: "File is larger than 25 MB" };
  const bytes = Buffer.from(await file.arrayBuffer());
  // the stored type comes from the validated extension + magic bytes, never from the client's file.type
  const type = detectHandoutType(file.name, bytes);
  if (!type.ok) return { error: type.error };
  const itemId = String(fd.get("itemId") || "") || null;
  if (itemId && !(await db.pathItem.findFirst({ where: { id: itemId, section: { pathId: path.id } } }))) return { error: "Invalid item" };
  let storageKey: string;
  try {
    storageKey = await saveFile(me.orgId, bytes);
  } catch (e) {
    // StorageError messages are user-safe ("File storage is not configured" / "temporarily unavailable")
    if (e instanceof StorageError) return { error: e.message };
    throw e;
  }
  await db.handout.create({
    data: {
      orgId: me.orgId, pathId: path.id, itemId, filename: file.name, mime: type.mime,
      size: file.size, mustRead: fd.get("mustRead") === "on", storageKey,
      // text is indexed for AI chat; PDF/Office text extraction is a known gap
      extractedText: ext === "txt" || ext === "md" ? bytes.toString("utf8").slice(0, 200_000) : "",
    },
  });
  revalidatePath(`/paths/${path.id}`);
}

export async function deleteHandout(fd: FormData) {
  const me = await requirePermission("paths:manage");
  const h = await db.handout.findFirst({ where: { id: String(fd.get("id")), orgId: me.orgId } });
  if (h) {
    await db.handout.delete({ where: { id: h.id } });
    // row first, then the object: a failed object delete leaves an unreachable orphan, never a broken row
    await deleteFile(h.orgId, h.storageKey).catch((e: unknown) => {
      console.error(`[storage] could not delete object for handout ${h.id}:`, e instanceof Error ? e.message : "unknown error");
    });
    revalidatePath(`/paths/${h.pathId}`);
  }
}

// Assign to an existing user directly, or invite by email with the path attached (ADM-13/14)
export async function assignPath(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("paths:manage");
  const path = await ownPath(me.orgId, String(fd.get("pathId")));
  if (path.status !== "PUBLISHED") return { error: "Publish the path before assigning it" };
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) return { error: "Enter a valid email" };
  const startDate = new Date(String(fd.get("startDate") || new Date().toISOString().slice(0, 10)));
  if (Number.isNaN(startDate.getTime())) return { error: "Invalid start date" };
  const mentorId = String(fd.get("mentorId") || "") || null;
  if (mentorId && (mentorId.length > 64 || !(await orgMentorOrNull(me.orgId, mentorId)))) return { error: "Choose a mentor from your organisation" };
  const message = String(fd.get("message") ?? "");

  const user = await db.user.findFirst({ where: { email, orgId: me.orgId } });
  if (user) {
    await createAssignment({ orgId: me.orgId, userId: user.id, pathId: path.id, startDate, mentorId, assignerName: me.name, message });
    await audit(me.orgId, me.id, "path.assigned", `${path.id}:${email}`);
    revalidatePath(`/paths/${path.id}`);
    return { success: true, message: `Assigned "${path.title}" to ${email}.` };
  }
  if (await db.user.findUnique({ where: { email } })) return { error: "We could not assign this path to that email address. Use a different address or contact support." };
  const token = newToken();
  const tokenHash = sha256(token);
  const invitation = await db.invitation.create({
    data: {
      orgId: me.orgId, email, role: "CANDIDATE", invitedBy: me.id, pathId: path.id, startDate,
      tokenHash, expiresAt: new Date(Date.now() + 7 * 86400_000),
    },
  });
  const link = `${appUrl()}/invite/${token}`;
  const { sent: emailSent } = await sendEmail(
    me.orgId, email, `${me.name} invited you to onboard at ${me.org.name}`,
    `You have been assigned "${path.title}", starting ${startDate.toDateString()}.\n${message}\n\nSign up: ${link}`,
  );
  if (emailSent) await markInviteEmailed(invitation.id, tokenHash);
  await audit(me.orgId, me.id, "path.assigned", `${path.id}:${email}`);
  revalidatePath(`/paths/${path.id}`);
  if (emailSent) return { success: true, emailSent, message: `Invitation sent to ${email}. The path starts when they accept.` };
  // Only the token hash is stored, so this response is the one time the manager can see the raw link.
  return {
    success: true,
    emailSent,
    inviteLink: link,
    message: `The invitation email was not sent. Copy this link and send it to ${email}. It is shown only once and expires in 7 days.`,
  };
}
