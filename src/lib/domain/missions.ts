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
