import { z } from "zod";
import { Prisma } from "@prisma/client";
import { type DbClient } from "../db";
import { can } from "../rbac";
import { orgMentorOrNull, orgRepoOrNull } from "./org-refs";

// Missions: one service (repository), one real task, a rubric. One row per version; only DRAFT rows are editable.
// Design: docs/plans/2026-12-02-mission-model.md. Every function is scoped by the caller's orgId and checks the role.

export type MissionActor = { id: string; orgId: string; role: string };
export type MissionStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export type MissionError = "forbidden" | "not_found" | "invalid" | "conflict";
export type MissionResult<T> = { ok: true; value: T } | { ok: false; error: MissionError; message: string };

const fail = (error: MissionError, message: string): { ok: false; error: MissionError; message: string } => ({ ok: false, error, message });

const idField = z.string().trim().min(1).max(64);

export const missionInputSchema = z.object({
  title: z.string().trim().min(3, "Enter a mission title of at least 3 characters").max(120),
  repoId: idField,
  pathId: idField.nullish(),
  mentorId: idField,
  taskTitle: z.string().trim().min(3, "Enter a task title of at least 3 characters").max(200),
  taskDescription: z.string().trim().max(5000).default(""),
  taskAcceptance: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  criteria: z
    .array(z.object({ text: z.string().trim().min(3, "Each criterion needs at least 3 characters").max(300), required: z.boolean().default(true) }))
    .max(15)
    .default([]),
});
export type MissionInput = z.input<typeof missionInputSchema>;

export function parseAcceptance(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const withCriteria = { criteria: { orderBy: { order: "asc" } } } satisfies Prisma.MissionInclude;
export type MissionWithCriteria = Prisma.MissionGetPayload<{ include: typeof withCriteria }>;

type ParsedInput = z.output<typeof missionInputSchema>;

// Resolve every referenced id inside the caller's org. Anything unknown or foreign reads as the same "invalid".
async function resolveRefs(client: DbClient, orgId: string, data: ParsedInput): Promise<MissionResult<null>> {
  if (!(await orgRepoOrNull(orgId, data.repoId, client))) return fail("invalid", "Choose a repository from your organisation");
  if (!(await orgMentorOrNull(orgId, data.mentorId, client))) return fail("invalid", "Choose an active mentor from your organisation");
  if (data.pathId && !(await client.learningPath.findFirst({ where: { id: data.pathId, orgId }, select: { id: true } }))) {
    return fail("invalid", "Choose a learning path from your organisation");
  }
  return { ok: true, value: null };
}

const fields = (data: ParsedInput) => ({
  title: data.title,
  repoId: data.repoId,
  pathId: data.pathId ?? null,
  mentorId: data.mentorId,
  taskTitle: data.taskTitle,
  taskDescription: data.taskDescription,
  taskAcceptance: JSON.stringify(data.taskAcceptance),
});

const criteriaRows = (orgId: string, data: ParsedInput) => data.criteria.map((c, order) => ({ orgId, text: c.text, required: c.required, order }));

function parse(input: unknown): MissionResult<ParsedInput> {
  const p = missionInputSchema.safeParse(input);
  if (p.success) return { ok: true, value: p.data };
  return fail("invalid", p.error.issues[0]?.message ?? "Check the mission details");
}

// Creates version 1 as a DRAFT. The creator is the owner.
export async function createMission(client: DbClient, me: MissionActor, input: unknown): Promise<MissionResult<MissionWithCriteria>> {
  if (!can(me.role, "missions:manage")) return fail("forbidden", "You do not have permission to manage missions");
  const parsed = parse(input);
  if (!parsed.ok) return parsed;
  const refs = await resolveRefs(client, me.orgId, parsed.value);
  if (!refs.ok) return refs;
  const lineageId = crypto.randomUUID();
  const mission = await client.mission.create({
    data: {
      orgId: me.orgId,
      lineageId,
      version: 1,
      status: "DRAFT",
      ownerId: me.id,
      ...fields(parsed.value),
      criteria: { create: criteriaRows(me.orgId, parsed.value) },
    },
    include: withCriteria,
  });
  return { ok: true, value: mission };
}

// Replaces the editable content of a DRAFT. PUBLISHED and ARCHIVED versions are never changed.
export async function updateMissionDraft(client: DbClient, me: MissionActor, id: string, input: unknown): Promise<MissionResult<MissionWithCriteria>> {
  if (!can(me.role, "missions:manage")) return fail("forbidden", "You do not have permission to manage missions");
  const existing = await client.mission.findFirst({ where: { id, orgId: me.orgId }, select: { status: true } });
  if (!existing) return fail("not_found", "Mission not found");
  if (existing.status !== "DRAFT") return fail("conflict", "Only a draft can be edited. Create a new version to change a published mission");
  const parsed = parse(input);
  if (!parsed.ok) return parsed;
  const refs = await resolveRefs(client, me.orgId, parsed.value);
  if (!refs.ok) return refs;
  try {
    // Status in the where clause: if the mission was published between the read and this write, nothing is changed.
    const mission = await client.mission.update({
      where: { id, orgId: me.orgId, status: "DRAFT" },
      data: { ...fields(parsed.value), criteria: { deleteMany: {}, create: criteriaRows(me.orgId, parsed.value) } },
      include: withCriteria,
    });
    return { ok: true, value: mission };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") return fail("conflict", "This mission is no longer a draft");
    throw e;
  }
}

export async function getMission(client: DbClient, me: MissionActor, id: string): Promise<MissionResult<MissionWithCriteria>> {
  if (!can(me.role, "missions:view")) return fail("forbidden", "You do not have permission to view missions");
  const mission = await client.mission.findFirst({ where: { id, orgId: me.orgId }, include: withCriteria });
  return mission ? { ok: true, value: mission } : fail("not_found", "Mission not found");
}

export type MissionListItem = Prisma.MissionGetPayload<{
  select: { id: true; lineageId: true; version: true; status: true; title: true; repoId: true; mentorId: true; ownerId: true; sourceSha: true; publishedAt: true; updatedAt: true };
}>;

export const MISSION_PAGE_SIZE = 25;

// Newest-updated first, cursor-paginated. Optional status filter.
export async function listMissions(
  client: DbClient,
  me: MissionActor,
  opts: { status?: MissionStatus; cursor?: string; take?: number } = {},
): Promise<MissionResult<{ items: MissionListItem[]; nextCursor: string | null }>> {
  if (!can(me.role, "missions:view")) return fail("forbidden", "You do not have permission to view missions");
  const take = Math.min(Math.max(opts.take ?? MISSION_PAGE_SIZE, 1), 100);
  const rows = await client.mission.findMany({
    where: { orgId: me.orgId, ...(opts.status ? { status: opts.status } : {}) },
    select: { id: true, lineageId: true, version: true, status: true, title: true, repoId: true, mentorId: true, ownerId: true, sourceSha: true, publishedAt: true, updatedAt: true },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 0 } : {}),
  });
  const items = rows.slice(0, take);
  return { ok: true, value: { items, nextCursor: rows.length > take ? rows[take].id : null } };
}

// ---------- Lifecycle: publish, archive, revise ----------

// Runs fn atomically. A rolled-back test transaction client is already atomic, so it is used as is.
export function atomically<T>(client: DbClient, fn: (c: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in client ? client.$transaction(fn) : fn(client);
}

// Everything that must be true before a draft can be published. Returns every problem, not just the first.
export async function publishProblems(client: DbClient, orgId: string, m: MissionWithCriteria): Promise<{ problems: string[]; sha: string | null }> {
  const problems: string[] = [];
  const repo = await client.repository.findFirst({ where: { id: m.repoId, orgId }, select: { lastSyncedSha: true } });
  if (!repo) problems.push("The repository no longer exists");
  else if (!repo.lastSyncedSha) problems.push("The repository has not been analysed yet. Run a sync first so the mission can be pinned to a commit");
  if (!(await orgMentorOrNull(orgId, m.mentorId, client))) problems.push("The mentor is no longer an active member. Choose another mentor");
  if (m.pathId && !(await client.learningPath.findFirst({ where: { id: m.pathId, orgId }, select: { id: true } }))) problems.push("The linked learning path no longer exists");
  if (!m.taskTitle.trim()) problems.push("Add a task title");
  if (!m.taskDescription.trim()) problems.push("Add a task description");
  if (!m.criteria.some((c) => c.required)) problems.push("Add at least one required rubric criterion");
  return { problems, sha: repo?.lastSyncedSha ?? null };
}

// DRAFT -> PUBLISHED. Pins the repository's current analysed commit and archives the previous published version
// of the same mission in the same transaction, so at most one version per mission is PUBLISHED.
export async function publishMission(client: DbClient, me: MissionActor, id: string): Promise<MissionResult<MissionWithCriteria>> {
  if (!can(me.role, "missions:manage")) return fail("forbidden", "You do not have permission to manage missions");
  return atomically(client, async (tx): Promise<MissionResult<MissionWithCriteria>> => {
    const m = await tx.mission.findFirst({ where: { id, orgId: me.orgId }, include: withCriteria });
    if (!m) return fail("not_found", "Mission not found");
    if (m.status !== "DRAFT") return fail("conflict", "Only a draft can be published");
    const { problems, sha } = await publishProblems(tx, me.orgId, m);
    if (problems.length || !sha) return fail("invalid", `Cannot publish yet. ${problems.join(". ")}.`);
    const done = await tx.mission.updateMany({
      // updatedAt is part of the guard: every draft edit bumps it, so an edit made after the snapshot above was read
      // (and validated) makes this match nothing and the draft is not published unvalidated.
      where: { id, orgId: me.orgId, status: "DRAFT", updatedAt: m.updatedAt },
      data: { status: "PUBLISHED", sourceSha: sha, publishedAt: new Date(), publishedById: me.id },
    });
    if (done.count !== 1) return fail("conflict", "This mission was changed while it was being published. Review it and publish again");
    await tx.mission.updateMany({ where: { orgId: me.orgId, lineageId: m.lineageId, status: "PUBLISHED", id: { not: id } }, data: { status: "ARCHIVED" } });
    // Same transaction as the status change: a published mission always has its audit entry, or nothing is published.
    await tx.auditLog.create({ data: { orgId: me.orgId, actorId: me.id, action: "mission.published", target: `${id}:v${m.version}:${sha}` } });
    return { ok: true, value: await tx.mission.findFirstOrThrow({ where: { id, orgId: me.orgId }, include: withCriteria }) };
  });
}

// DRAFT or PUBLISHED -> ARCHIVED (a draft is discarded this way). Content and the pinned sha are kept.
export async function archiveMission(client: DbClient, me: MissionActor, id: string): Promise<MissionResult<MissionWithCriteria>> {
  if (!can(me.role, "missions:manage")) return fail("forbidden", "You do not have permission to manage missions");
  return atomically(client, async (tx): Promise<MissionResult<MissionWithCriteria>> => {
    const m = await tx.mission.findFirst({ where: { id, orgId: me.orgId }, select: { id: true, version: true } });
    if (!m) return fail("not_found", "Mission not found");
    const done = await tx.mission.updateMany({ where: { id, orgId: me.orgId, status: { in: ["DRAFT", "PUBLISHED"] } }, data: { status: "ARCHIVED" } });
    if (done.count !== 1) return fail("conflict", "This mission is already archived");
    await tx.auditLog.create({ data: { orgId: me.orgId, actorId: me.id, action: "mission.archived", target: `${id}:v${m.version}` } });
    return { ok: true, value: await tx.mission.findFirstOrThrow({ where: { id, orgId: me.orgId }, include: withCriteria }) };
  });
}

// PUBLISHED -> a new DRAFT with version = highest version of the mission + 1 and the same content.
// The published row is never touched, so what a learner already took stays exactly as it was.
export async function reviseMission(client: DbClient, me: MissionActor, id: string): Promise<MissionResult<MissionWithCriteria>> {
  if (!can(me.role, "missions:manage")) return fail("forbidden", "You do not have permission to manage missions");
  try {
    return await atomically(client, async (tx): Promise<MissionResult<MissionWithCriteria>> => {
      const src = await tx.mission.findFirst({ where: { id, orgId: me.orgId }, include: withCriteria });
      if (!src) return fail("not_found", "Mission not found");
      if (src.status !== "PUBLISHED") return fail("conflict", "Only a published mission can get a new version");
      const open = await tx.mission.findFirst({ where: { orgId: me.orgId, lineageId: src.lineageId, status: "DRAFT" }, select: { id: true } });
      if (open) return fail("conflict", "A draft of the next version already exists. Edit or archive it first");
      const top = await tx.mission.aggregate({ where: { orgId: me.orgId, lineageId: src.lineageId }, _max: { version: true } });
      const next = await tx.mission.create({
        data: {
          orgId: me.orgId, lineageId: src.lineageId, version: (top._max.version ?? src.version) + 1, status: "DRAFT", ownerId: me.id,
          repoId: src.repoId, pathId: src.pathId, mentorId: src.mentorId, title: src.title, taskTitle: src.taskTitle,
          taskDescription: src.taskDescription, taskAcceptance: src.taskAcceptance,
          criteria: { create: src.criteria.map((c) => ({ orgId: me.orgId, text: c.text, required: c.required, order: c.order })) },
        },
        include: withCriteria,
      });
      await tx.auditLog.create({ data: { orgId: me.orgId, actorId: me.id, action: "mission.revised", target: `${next.id}:v${next.version}:from:${id}` } });
      return { ok: true, value: next };
    });
  } catch (e) {
    // Lost a race for the same version number: the unique (lineageId, version) index rejected the loser.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return fail("conflict", "Another new version was just created. Reload the page");
    throw e;
  }
}

// All versions of one mission, newest first.
export async function listVersions(client: DbClient, me: MissionActor, lineageId: string) {
  if (!can(me.role, "missions:view")) return [];
  return client.mission.findMany({ where: { orgId: me.orgId, lineageId }, select: { id: true, version: true, status: true, publishedAt: true }, orderBy: { version: "desc" }, take: 100 });
}
