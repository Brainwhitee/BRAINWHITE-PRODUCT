import { db } from "../db";
import { notify, sendEmail } from "../mailer";
import { computeMetrics, type Metrics } from "./metrics";
import { callAi, isAiConfigured } from "../ai";
import { orgRecipients } from "./org-refs";
import { Prisma, type Report } from "@prisma/client";

const DAY = 86400_000;
const n = (v: number | null | undefined, unit = "") => (v == null ? "n/a" : `${v}${unit}`);

// Deterministic narrative: every sentence is a template over computed metrics (AI-06: no invented numbers).
export function templateNarrative(m: Metrics, type: "WEEKLY" | "FINAL"): string {
  const L = m.learning, T = m.tasks, G = m.github;
  const strengths: string[] = [];
  const concerns: string[] = [];
  if (L.completionPct >= 60) strengths.push(`${L.completionPct}% of the mandatory learning path is complete`);
  if (T.onTimeRatePct != null && T.onTimeRatePct >= 80) strengths.push(`${T.onTimeRatePct}% of finished tasks were on time`);
  if (G.avgPrScore != null && G.avgPrScore >= 75) strengths.push(`pull requests average ${G.avgPrScore}/100`);
  if ((G.prScoreTrend ?? 0) > 5) strengths.push("PR quality is trending up");
  if (L.scheduleAdherencePct != null && L.scheduleAdherencePct >= 80) strengths.push(`${L.scheduleAdherencePct}% schedule adherence`);
  for (const r of m.overall.riskFlags) concerns.push(r);
  if (G.conflictedPrs > 0) concerns.push(`${G.conflictedPrs} PR(s) hit merge conflicts`);
  if (T.blockedHours > 0) concerns.push(`${T.blockedHours}h spent blocked on tasks`);
  if (G.avgPrScore != null && G.avgPrScore < 75) {
    const weakest = Object.entries(G.subScores).filter(([, v]) => v != null).sort((a, b) => (a[1] as number) - (b[1] as number))[0];
    if (weakest) concerns.push(`weakest PR area is ${weakest[0]} (${weakest[1]}/100)`);
  }

  const lines = [
    `${m.candidate.name} is on day ${m.candidate.dayNumber} of "${m.candidate.path}". Period ${m.period.start} to ${m.period.end}.`,
    `Learning: ${L.completionPct}% of the mandatory path complete; ${L.itemsCompletedThisPeriod.length} item(s) finished this period; ${L.timeSpentMinutesPeriod} active minutes this period (${L.timeSpentMinutesTotal} in total); schedule adherence ${n(L.scheduleAdherencePct, "%")}; must-read handouts opened ${L.mustReadHandoutsOpened}.`,
    `Tasks: ${T.done}/${T.total} done; ${n(T.doneOfDuePct, "%")} of tasks due so far are done; on-time rate ${n(T.onTimeRatePct, "%")}.`,
    `GitHub: ${G.commits} commit(s), ${G.prsOpened} PR(s) opened, ${G.prsMerged} merged; average PR score ${n(G.avgPrScore)}/100; ${G.conflictedPrs} PR(s) with merge conflicts.`,
    strengths.length ? `Strengths: ${strengths.join("; ")}.` : "Strengths: not enough data yet.",
    concerns.length ? `Concerns: ${concerns.join("; ")}.` : "Concerns: none flagged.",
  ];
  if (L.mostQuestionedItems.length)
    lines.push(`Most questions asked about: ${L.mostQuestionedItems.map((i) => `${i.item} (${i.questions})`).join(", ")}.`);
  if (type === "WEEKLY") {
    const focus = T.overdue.length ? `finish the overdue task(s): ${T.overdue.join(", ")}` : L.completionPct < 100 ? "keep progressing through the next learning items" : "start the next assigned task";
    lines.push(`Recommended focus next week: ${focus}.`);
  } else {
    const ready = (m.overall.readinessScore ?? 0) >= 75 && m.overall.riskFlags.length === 0;
    lines.push(`Overall readiness score: ${n(m.overall.readinessScore)}/100. Recommendation: ${ready ? "READY" : "NEEDS MORE TIME"}${ready ? "." : concerns.length ? ` — focus areas: ${concerns.join("; ")}.` : "."}`);
    if (m.qualitative.mentorRubricAvg != null) lines.push(`Mentor rubric average: ${m.qualitative.mentorRubricAvg}/5.`);
  }
  return lines.join("\n\n");
}

// If an LLM rewrites the narrative, reject it unless every number it states already exists in the facts.
export function numbersGrounded(text: string, facts: string) {
  const allowed = new Set(facts.match(/\d+(?:\.\d+)?/g) ?? []);
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).every((x) => allowed.has(x));
}

async function llmNarrative(m: Metrics, base: string): Promise<string | null> {
  if (!isAiConfigured()) return null;
  const facts = JSON.stringify(m);
  try {
    const { text } = await callAi({
      task: "report",
      messages: [
        {
          role: "system",
          content:
            "You write concise, constructive onboarding progress reports for managers. Use ONLY the numbers and facts in the JSON. Never invent or compute new numbers. Plain paragraphs, no markdown.",
        },
        {
          role: "user",
          content: `Facts JSON:\n${facts}\n\nDraft to improve (keep all facts accurate):\n${base}`,
        },
      ],
      maxTokens: 900,
      temperature: 0.1,
    });
    return text && numbersGrounded(text, facts + base) ? text.trim() : null;
  } catch {
    return null;
  }
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// Claim first, then generate, then fill. With a periodKey (scheduler), the row is created before the LLM call and
// the emails; a concurrent tick hits the (assignmentId, type, periodKey) unique index and gets null, so it neither
// calls the LLM nor sends email. The claimed row already holds real metrics and the template narrative, so it is a
// valid report even if the process dies before the LLM rewrite. Manual reports pass no key and never collide.
export async function generateReport(assignmentId: string, type: "WEEKLY" | "FINAL"): Promise<Report>;
export async function generateReport(assignmentId: string, type: "WEEKLY" | "FINAL", opts: { periodKey: string }): Promise<Report | null>;
export async function generateReport(assignmentId: string, type: "WEEKLY" | "FINAL", opts: { periodKey?: string } = {}) {
  const a = await db.assignment.findUniqueOrThrow({ where: { id: assignmentId }, include: { path: true } });
  const end = new Date();
  const start = type === "FINAL" ? a.startDate : new Date(end.getTime() - 7 * DAY);
  const m = await computeMetrics(assignmentId, start, end);
  const base = templateNarrative(m, type);
  let report;
  try {
    report = await db.report.create({
      data: { orgId: a.orgId, assignmentId, type, periodKey: opts.periodKey, periodStart: start, periodEnd: end, metrics: JSON.stringify(m), narrative: base },
    });
  } catch (e) {
    if (opts.periodKey && isUniqueViolation(e)) return null;
    throw e;
  }
  const narrative = (await llmNarrative(m, base)) ?? base;
  if (narrative !== base) report = await db.report.update({ where: { id: report.id }, data: { narrative } });
  // Org-scoped, active recipients only (one query): a legacy id pointing at another org's user never receives this report.
  for (const u of await orgRecipients(a.orgId, [a.mentorId, a.path.createdBy])) {
    await sendEmail(a.orgId, u.email, `${type === "FINAL" ? "Final" : "Weekly"} onboarding report: ${m.candidate.name}`, `${narrative}\n\nFull report: ${process.env.APP_URL}/reports/${report.id}`);
    await notify(u.id, `${type === "FINAL" ? "Final" : "Weekly"} report ready`, m.candidate.name);
  }
  return db.report.update({ where: { id: report.id }, data: { sentAt: new Date() } });
}

export const JOBS_PAGE_SIZE = 200;

// Open task assignments that still need a reminder or an overdue alert, read in id-cursor pages so a tick never
// loads every row at once. Candidates and overdue-alert recipients are loaded with one user query per page instead
// of per row. Both are org-scoped like orgRecipients: a cross-tenant assignment never resolves a foreign user, and
// recipients (mentor, path creator) must also be ACTIVE.
async function* tasksNeedingAlerts(now: Date, orgId: string | undefined, pageSize: number) {
  let cursor: string | undefined;
  for (;;) {
    const page = await db.taskAssignment.findMany({
      where: {
        status: { not: "DONE" },
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(orgId ? { assignment: { orgId } } : {}),
        OR: [
          { reminderSent: false, dueAt: { gt: now, lte: new Date(now.getTime() + DAY) } },
          { overdueAlerted: false, dueAt: { lt: now } },
        ],
      },
      include: { task: true, assignment: { include: { path: true } } },
      orderBy: { id: "asc" },
      take: pageSize,
    });
    if (page.length === 0) return;
    const ids = page.flatMap((t) => [t.assignment.userId, t.assignment.mentorId, t.assignment.path.createdBy]);
    const users = await db.user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => Boolean(id)))] } } });
    const byId = new Map(users.map((u) => [u.id, u]));
    for (const t of page) {
      const inOrg = (id: string | null) => {
        const u = id ? byId.get(id) : undefined;
        return u && u.orgId === t.assignment.orgId ? u : undefined;
      };
      const recipients = [...new Set([t.assignment.mentorId, t.assignment.path.createdBy])]
        .map(inOrg)
        .filter((u): u is NonNullable<typeof u> => u !== undefined && u.status === "ACTIVE");
      yield [t, inOrg(t.assignment.userId), recipients] as const;
    }
    if (page.length < pageSize) return;
    cursor = page[page.length - 1].id;
  }
}

const errName = (e: unknown) => (e instanceof Error ? e.name : "unknown error");

// Scheduled work: deadline reminders/alerts (ADM-20), weekly reports (ADM-24), final reports (ADM-25).
// orgId limits the run to one organisation (manual "Run Background Jobs"); the scheduler passes none.
// Each unit of work is isolated: one failure is counted in `failed` and logged by error class only
// (messages can carry PII or connection strings), and the remaining work still runs.
export async function runJobs(orgId?: string, opts: { pageSize?: number } = {}) {
  const now = new Date();
  const out = { reminders: 0, overdue: 0, weekly: 0, final: 0, failed: 0 };
  const fail = (what: string, e: unknown) => {
    out.failed++;
    console.error(`[jobs] ${what} failed`, errName(e));
  };

  for await (const [t, cand, recipients] of tasksNeedingAlerts(now, orgId, opts.pageSize ?? JOBS_PAGE_SIZE)) {
    let claimedReminder = false;
    let claimedOverdue = false;
    try {
      const left = t.dueAt.getTime() - now.getTime();
      if (!cand) continue;
      if (left > 0 && left <= DAY && !t.reminderSent) {
        // Claim first so overlapping cron ticks cannot both send the reminder.
        const res = await db.taskAssignment.updateMany({ where: { id: t.id, reminderSent: false }, data: { reminderSent: true } });
        if (res.count > 0) {
          claimedReminder = true;
          await sendEmail(t.assignment.orgId, cand.email, `Reminder: "${t.task.title}" is due within 24h`, `Due ${t.dueAt.toString()}\n${process.env.APP_URL}/tasks/${t.id}`);
          await notify(cand.id, "Task due within 24h", t.task.title);
          claimedReminder = false;
          out.reminders++;
        }
      }
      if (left < 0 && !t.overdueAlerted) {
        // Claim the flag atomically first so overlapping ticks cannot both notify.
        const res = await db.taskAssignment.updateMany({ where: { id: t.id, overdueAlerted: false }, data: { overdueAlerted: true } });
        if (res.count > 0) {
          claimedOverdue = true;
          for (const u of recipients)
            await notify(u.id, "Task overdue", `${cand.name}: ${t.task.title}`);
          claimedOverdue = false;
          out.overdue++;
        }
      }
    } catch (e) {
      fail("task reminder/alert", e);
      // Release any claim so a later tick retries (at-least-once delivery).
      if (claimedReminder) {
        try {
          await db.taskAssignment.updateMany({ where: { id: t.id, reminderSent: true }, data: { reminderSent: false } });
        } catch (releaseErr) {
          fail("reminder claim release", releaseErr);
        }
      }
      if (claimedOverdue) {
        try {
          await db.taskAssignment.updateMany({ where: { id: t.id, overdueAlerted: true }, data: { overdueAlerted: false } });
        } catch (releaseErr) {
          fail("overdue claim release", releaseErr);
        }
      }
    }
  }

  const active = await db.assignment.findMany({
    where: { status: "ACTIVE", ...(orgId ? { orgId } : {}) },
    include: { reports: { where: { type: "WEEKLY" }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  for (const a of active) {
    const last = a.reports[0];
    const since = last ? last.createdAt : a.startDate;
    if (a.startDate <= now && now.getTime() - since.getTime() >= 7 * DAY) {
      // Ticks that read the same `since` share one key, so the unique index lets only one of them generate.
      try {
        if (await generateReport(a.id, "WEEKLY", { periodKey: since.toISOString() })) out.weekly++;
      } catch (e) {
        fail("weekly report", e);
      }
    }
  }
  const completed = await db.assignment.findMany({ where: { status: "COMPLETED", ...(orgId ? { orgId } : {}), reports: { none: { type: "FINAL" } } } });
  for (const a of completed) {
    try {
      if (await generateReport(a.id, "FINAL", { periodKey: "final" })) out.final++;
    } catch (e) {
      fail("final report", e);
    }
  }
  return out;
}