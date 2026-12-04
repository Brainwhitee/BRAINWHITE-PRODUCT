import type { Metrics } from "./metrics";

// Neutral, factual sentences about an assignment for manager-facing screens.
// The strategy says we do not rank or score people in the UI, so this turns the
// same metrics the risk flags use into plain statements ("2 items past due")
// instead of showing "at risk", "behind schedule" or a 0-100 PR score.
// Thresholds mirror computeMetrics() so a flagged assignment always gets a note.
export type ProgressNoteInput = {
  candidate: Pick<Metrics["candidate"], "dayNumber">;
  learning: Pick<Metrics["learning"], "scheduleAdherencePct">;
  tasks: Pick<Metrics["tasks"], "overdue">;
  github: Pick<Metrics["github"], "avgPrScore" | "avgReviewRoundsToMerge">;
  // computeMetrics types this as string, but it is null when nothing has been recorded yet.
  overall: Pick<Metrics["overall"], "riskFlags"> & { lastActivity: string | null };
};

const DAY = 86_400_000;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function progressNotes(m: ProgressNoteInput, now: Date): string[] {
  const notes: string[] = [];
  const overdue = m.tasks.overdue.length;
  if (overdue) notes.push(`${plural(overdue, "item", "items")} past due`);

  const adherence = m.learning.scheduleAdherencePct;
  if (adherence != null && adherence < 80) notes.push(`${adherence}% of items due so far finished on schedule`);

  const elapsedDays = m.candidate.dayNumber - 1;
  if (elapsedDays >= 3) {
    if (!m.overall.lastActivity) notes.push("No activity recorded yet");
    else {
      const idle = Math.floor((now.getTime() - new Date(m.overall.lastActivity).getTime()) / DAY);
      if (idle > 3) notes.push(`Last active ${plural(idle, "day", "days")} ago`);
    }
  }

  if (m.github.avgPrScore != null && m.github.avgPrScore < 50) {
    const rounds = m.github.avgReviewRoundsToMerge;
    notes.push(rounds != null ? `Merged PRs took ${plural(rounds, "review round", "review rounds")} on average` : "Open PR feedback to discuss");
  }

  if (!notes.length && m.overall.riskFlags.length) notes.push("Worth a check-in");
  return notes;
}
