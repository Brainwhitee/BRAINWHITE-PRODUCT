import { z } from "zod";
import { Prisma } from "@prisma/client";
import { type DbClient } from "../db";
import { can } from "../rbac";
import { notify } from "../mailer";
import { atomically, type MissionActor, type MissionError, type MissionResult } from "./missions";

// Learner evidence for a pinned mission version, and the mentor's rubric decision on it.
// Design: docs/plans/2026-12-02-mission-evidence.md. Every query is scoped by the caller's orgId.

const fail = (error: MissionError, message: string): { ok: false; error: MissionError; message: string } => ({ ok: false, error, message });
const idField = z.string().trim().min(1).max(64);

export const evidenceInputSchema = z.object({
  assignmentId: idField,
  missionId: idField,
  prUrl: z.string().trim().min(1, "Enter the pull request link").max(300),
  explanation: z
    .string()
    .trim()
    .min(50, "Explain your design and test decisions in at least 50 characters")
    .max(4000, "Keep the explanation under 4000 characters"),
});

export const OUTCOMES = ["ACCEPTED", "REVISION_REQUESTED"] as const;
export type DecisionOutcome = (typeof OUTCOMES)[number];

export const decisionInputSchema = z
  .object({
    outcome: z.enum(OUTCOMES, { message: "Choose accept or request revision" }),
    reason: z.string().trim().max(2000, "Keep the reason under 2000 characters").default(""),
    criteria: z
      .array(z.object({ criterionId: idField, met: z.boolean(), note: z.string().trim().max(500).default("") }))
      .max(15),
  })
  .refine((d) => d.outcome !== "REVISION_REQUESTED" || d.reason.length >= 10, {
    message: "Say what needs to change (at least 10 characters)",
    path: ["reason"],
  });
export type CriterionResult = { criterionId: string; met: boolean; note: string };

// https://github.com/<owner>/<name>/pull/<number>, optionally followed by a tab such as /files. Anything else is rejected.
export function parseGithubPrUrl(raw: string): { owner: string; name: string; number: number } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !["github.com", "www.github.com"].includes(u.hostname.toLowerCase()) || u.username || u.password || u.port) return null;
  const m = /^\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})(?:\/(?:files|commits|checks))?\/?$/.exec(u.pathname);
  return m ? { owner: m[1], name: m[2], number: Number(m[3]) } : null;
}

// The person who reviews an assignment's mission evidence: the assignment's mentor, or the mission's mentor if none is set.
export const reviewerIdFor = (assignment: { mentorId: string | null }, mission: { mentorId: string }) => assignment.mentorId ?? mission.mentorId;

// In-app notification, only to a user who still belongs to the org (ids on missions and assignments are plain strings).
async function notifyMember(tx: DbClient, orgId: string, userId: string, title: string, body: string) {
  if (await tx.user.findFirst({ where: { id: userId, orgId }, select: { id: true } })) await notify(userId, title, body, tx);
}

// Owners/managers, or the assignment's reviewer. Never the learner on their own evidence.
const mayReview = (me: MissionActor, ev: { learnerId: string; assignment: { mentorId: string | null }; mission: { mentorId: string } }) =>
  me.id !== ev.learnerId && (can(me.role, "missions:manage") || me.id === reviewerIdFor(ev.assignment, ev.mission));

const isP2002 = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// Learner submits (or, after a revision request, resubmits) evidence for a mission of their own assignment.
// The first submission pins the mission version; resubmissions stay on that version even if a newer one is published.
export async function submitEvidence(client: DbClient, me: MissionActor, input: unknown) {
  if (!can(me.role, "learning:own")) return fail("forbidden", "You cannot submit evidence");
  const p = evidenceInputSchema.safeParse(input);
  if (!p.success) return fail("invalid", p.error.issues[0]?.message ?? "Check the evidence details");
  const { assignmentId, missionId, prUrl, explanation } = p.data;
  const assignment = await client.assignment.findFirst({ where: { id: assignmentId, orgId: me.orgId, userId: me.id }, select: { id: true, pathId: true, mentorId: true } });
  if (!assignment) return fail("not_found", "Assignment not found");
  const mission = await client.mission.findFirst({
    where: { id: missionId, orgId: me.orgId, pathId: assignment.pathId },
    select: { id: true, lineageId: true, version: true, status: true, title: true, mentorId: true, repo: { select: { source: true, location: true } } },
  });
  if (!mission) return fail("not_found", "This mission is not part of your assignment");
  const pr = parseGithubPrUrl(prUrl);
  if (!pr) return fail("invalid", "Enter a GitHub pull request link, like https://github.com/owner/repo/pull/12");
  if (mission.repo.source !== "github") return fail("invalid", "This mission's repository is not connected from GitHub, so a pull request cannot be linked");
  if (`${pr.owner}/${pr.name}`.toLowerCase() !== mission.repo.location.toLowerCase()) {
    return fail("invalid", `The pull request must be in ${mission.repo.location}`);
  }

  try {
    return await atomically(client, async (tx): Promise<MissionResult<{ id: string; version: number }>> => {
      const latest = await tx.missionEvidence.findFirst({
        where: { orgId: me.orgId, assignmentId, lineageId: mission.lineageId },
        orderBy: { version: "desc" },
        select: { version: true, missionId: true, decision: { select: { outcome: true } } },
      });
      if (!latest && mission.status !== "PUBLISHED") return fail("conflict", "This mission version is no longer open for new submissions");
      if (latest && latest.missionId !== mission.id) return fail("conflict", "You are already working on another version of this mission");
      if (latest && !latest.decision) return fail("conflict", "Your previous submission is waiting for review");
      if (latest?.decision?.outcome === "ACCEPTED") return fail("conflict", "This mission has already been accepted");
      const version = (latest?.version ?? 0) + 1;
      const ev = await tx.missionEvidence.create({
        data: {
          orgId: me.orgId, assignmentId, missionId: mission.id, lineageId: mission.lineageId, learnerId: me.id, version,
          prUrl: `https://github.com/${pr.owner}/${pr.name}/pull/${pr.number}`, explanation,
        },
        select: { id: true, version: true },
      });
      await tx.auditLog.create({ data: { orgId: me.orgId, actorId: me.id, action: "mission.evidence_submitted", target: `${ev.id}:v${version}` } });
      await notifyMember(tx, me.orgId, reviewerIdFor(assignment, mission), "Mission evidence to review", `New evidence (version ${version}) was submitted for "${mission.title}".`);
      return { ok: true, value: ev };
    });
  } catch (e) {
    // Two submissions raced for the same version number; the unique (assignmentId, lineageId, version) index rejected one.
    if (isP2002(e)) return fail("conflict", "This evidence was already submitted. Reload the page");
    throw e;
  }
}

// Mentor or manager accepts the evidence or requests a revision. Each evidence version gets at most one decision,
// and only the latest version of a chain can be decided.
export async function decideEvidence(client: DbClient, me: MissionActor, evidenceId: string, input: unknown) {
  const ev = await client.missionEvidence.findFirst({
    where: { id: evidenceId, orgId: me.orgId },
    select: {
      id: true, version: true, assignmentId: true, lineageId: true, learnerId: true, decision: { select: { id: true } },
      assignment: { select: { mentorId: true } },
      mission: { select: { title: true, mentorId: true, criteria: { select: { id: true, required: true }, orderBy: { order: "asc" } } } },
    },
  });
  if (!ev) return fail("not_found", "Submission not found");
  if (!mayReview(me, ev)) return fail("forbidden", "You cannot review this submission");
  if (ev.decision) return fail("conflict", "This submission has already been reviewed");
  const p = decisionInputSchema.safeParse(input);
  if (!p.success) return fail("invalid", p.error.issues[0]?.message ?? "Check the decision");
  const { outcome, reason } = p.data;

  const byId = new Map(p.data.criteria.map((c) => [c.criterionId, c]));
  const known = new Set(ev.mission.criteria.map((c) => c.id));
  if (byId.size !== p.data.criteria.length || byId.size !== known.size || [...byId.keys()].some((id) => !known.has(id))) {
    return fail("invalid", "Mark every rubric criterion of this mission exactly once");
  }
  if (outcome === "ACCEPTED" && ev.mission.criteria.some((c) => c.required && !byId.get(c.id)?.met)) {
    return fail("invalid", "Every required criterion must be met to accept. Request a revision instead");
  }
  const results: CriterionResult[] = ev.mission.criteria.map((c) => byId.get(c.id) as CriterionResult);

  try {
    return await atomically(client, async (tx): Promise<MissionResult<{ id: string; outcome: DecisionOutcome }>> => {
      const latest = await tx.missionEvidence.findFirst({ where: { orgId: me.orgId, assignmentId: ev.assignmentId, lineageId: ev.lineageId }, orderBy: { version: "desc" }, select: { version: true } });
      if (latest && latest.version !== ev.version) return fail("conflict", "A newer submission exists. Review that one instead");
      const d = await tx.missionDecision.create({
        data: { orgId: me.orgId, evidenceId: ev.id, reviewerId: me.id, outcome, reason, criteria: JSON.stringify(results) },
        select: { id: true },
      });
      await tx.auditLog.create({ data: { orgId: me.orgId, actorId: me.id, action: "mission.evidence_decided", target: `${ev.id}:v${ev.version}:${outcome}` } });
      const body = outcome === "ACCEPTED"
        ? `Your evidence for "${ev.mission.title}" was accepted.${reason ? ` ${reason.slice(0, 300)}` : ""}`
        : `A revision was requested for "${ev.mission.title}": ${reason.slice(0, 300)}`;
      await notifyMember(tx, me.orgId, ev.learnerId, outcome === "ACCEPTED" ? "Mission accepted" : "Mission revision requested", body);
      return { ok: true, value: { id: d.id, outcome } };
    });
  } catch (e) {
    // A concurrent reviewer decided first; the unique evidenceId index allows only one decision per version.
    if (isP2002(e)) return fail("conflict", "This submission has already been reviewed");
    throw e;
  }
}


// ---------- Reads for the learner and review screens ----------

const historySelect = {
  id: true, version: true, prUrl: true, explanation: true, submittedAt: true,
  decision: { select: { outcome: true, reason: true, criteria: true, decidedAt: true } },
} satisfies Prisma.MissionEvidenceSelect;
export type EvidenceVersion = Prisma.MissionEvidenceGetPayload<{ select: typeof historySelect }>;

export function parseCriterionResults(raw: string): CriterionResult[] {
  try {
    const v: unknown = JSON.parse(raw);
    return decisionInputSchema.shape.criteria.safeParse(v).data ?? [];
  } catch {
    return [];
  }
}

// The learner's missions for one of their assignments: pinned versions they started, and published ones not started yet.
export async function learnerMissions(client: DbClient, me: MissionActor, assignmentId: string) {
  const a = await client.assignment.findFirst({ where: { id: assignmentId, orgId: me.orgId, userId: me.id }, select: { pathId: true } });
  if (!a) return fail("not_found", "Assignment not found");
  const evidence = await client.missionEvidence.findMany({
    where: { orgId: me.orgId, assignmentId }, orderBy: { version: "desc" }, take: 200, select: { ...historySelect, missionId: true, lineageId: true },
  });
  const missions = await client.mission.findMany({
    where: {
      orgId: me.orgId, pathId: a.pathId,
      OR: [{ id: { in: evidence.map((e) => e.missionId) } }, { status: "PUBLISHED", lineageId: { notIn: evidence.map((e) => e.lineageId) } }],
    },
    include: { criteria: { orderBy: { order: "asc" } }, repo: { select: { location: true, source: true } } },
    orderBy: { createdAt: "asc" }, take: 50,
  });
  return { ok: true as const, value: missions.map((m) => ({ mission: m, history: evidence.filter((e) => e.missionId === m.id) })) };
}

// One submission with its mission rubric and the whole version history, for its reviewer.
export async function getEvidenceForReview(client: DbClient, me: MissionActor, evidenceId: string) {
  const ev = await client.missionEvidence.findFirst({
    where: { id: evidenceId, orgId: me.orgId },
    select: {
      ...historySelect, learnerId: true, assignmentId: true, lineageId: true, assignment: { select: { mentorId: true } },
      mission: { include: { criteria: { orderBy: { order: "asc" } }, repo: { select: { location: true } } } },
    },
  });
  if (!ev) return fail("not_found", "Submission not found");
  if (!mayReview(me, ev)) return fail("forbidden", "You cannot review this submission");
  const [history, learner] = await Promise.all([
    client.missionEvidence.findMany({ where: { orgId: me.orgId, assignmentId: ev.assignmentId, lineageId: ev.lineageId }, orderBy: { version: "desc" }, take: 50, select: historySelect }),
    client.user.findFirst({ where: { id: ev.learnerId, orgId: me.orgId }, select: { name: true } }),
  ]);
  const latest = history[0]?.version === ev.version;
  return { ok: true as const, value: { evidence: ev, history, learnerName: learner?.name ?? "Unknown learner", latest } };
}

// Submissions waiting for a decision: all in the org for owners/managers, otherwise the ones this mentor reviews.
export async function reviewQueue(client: DbClient, me: MissionActor) {
  if (!can(me.role, "missions:view")) return [];
  const mine: Prisma.MissionEvidenceWhereInput = {
    OR: [{ assignment: { mentorId: me.id } }, { assignment: { mentorId: null }, mission: { mentorId: me.id } }],
  };
  const rows = await client.missionEvidence.findMany({
    where: { orgId: me.orgId, decision: { is: null }, learnerId: { not: me.id }, ...(can(me.role, "missions:manage") ? {} : mine) },
    orderBy: { submittedAt: "asc" }, take: 50,
    select: { id: true, version: true, submittedAt: true, learnerId: true, mission: { select: { title: true } } },
  });
  const names = await client.user.findMany({ where: { orgId: me.orgId, id: { in: rows.map((r) => r.learnerId) } }, select: { id: true, name: true } });
  const nameOf = new Map(names.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, learnerName: nameOf.get(r.learnerId) ?? "Unknown learner" }));
}