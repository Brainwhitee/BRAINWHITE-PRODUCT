import { describe, it, expect } from "vitest";
import { progressNotes, type ProgressNoteInput } from "./progress-notes";

const now = new Date("2026-12-10T12:00:00Z");
const base = (): ProgressNoteInput => ({
  candidate: { dayNumber: 10 },
  learning: { scheduleAdherencePct: 100 },
  tasks: { overdue: [] },
  github: { avgPrScore: 80, avgReviewRoundsToMerge: 1 },
  overall: { riskFlags: [], lastActivity: "2026-12-10T09:00:00Z" },
});

describe("progressNotes", () => {
  it("returns nothing for an assignment with no flags", () => {
    expect(progressNotes(base(), now)).toEqual([]);
  });

  it("states overdue items, schedule and idle days as plain facts", () => {
    const m = base();
    m.tasks.overdue = ["a", "b"];
    m.learning.scheduleAdherencePct = 60;
    m.overall.lastActivity = "2026-12-05T12:00:00Z";
    expect(progressNotes(m, now)).toEqual([
      "2 items past due",
      "60% of items due so far finished on schedule",
      "Last active 5 days ago",
    ]);
  });

  it("uses singular wording for one item", () => {
    const m = base();
    m.tasks.overdue = ["a"];
    expect(progressNotes(m, now)).toEqual(["1 item past due"]);
  });

  it("never shows a PR score, only review rounds", () => {
    const m = base();
    m.github = { avgPrScore: 30, avgReviewRoundsToMerge: 2.5 };
    const notes = progressNotes(m, now);
    expect(notes).toEqual(["Merged PRs took 2.5 review rounds on average"]);
    expect(notes.join(" ")).not.toMatch(/\/100|score|risk|behind/i);
  });

  it("reports missing activity only after the first three days", () => {
    const m = base();
    m.overall.lastActivity = null;
    expect(progressNotes(m, now)).toEqual(["No activity recorded yet"]);
    m.candidate.dayNumber = 2;
    expect(progressNotes(m, now)).toEqual([]);
  });

  it("falls back to a neutral note when a flag has no matching fact", () => {
    const m = base();
    m.overall.riskFlags = ["something new"];
    expect(progressNotes(m, now)).toEqual(["Worth a check-in"]);
  });
});
