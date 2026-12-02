# Mission evidence and mentor decision (L2-19, L2-21, L2-22)

Date: 2026-12-02. Stacked on the mission model (#44, #46, #48). Two PRs: domain + migration + tests, then UI + actions.

## Goal

A learner submits evidence for a published mission of their assignment: a GitHub PR link in the mission's repository and an explanation of design and test decisions. The assignment's mentor (or an owner/manager) reviews it against the mission rubric and accepts it or requests a revision with a reason. A revision leads to a new evidence version; reviewed versions are never changed.

## Link between learner and mission

There is no mission assignment table yet (L2-15). Evidence uses the existing `Assignment` (learner, path, mentor) and a mission whose `pathId` equals the assignment's `pathId`. The first submission pins the mission version row (`missionId`); resubmissions stay on it even after a newer version is published (which archives the old one). When L2-15 adds mission assignment, the lookup changes and the evidence table stays.

Reviewer: `Assignment.mentorId`, or `Mission.mentorId` when the assignment has no mentor. Owners and managers (`missions:manage`) can also decide. Nobody decides on their own evidence.

## Schema (migration `20261202180000_mission_evidence_decision`, additive)

- `MissionEvidence`: orgId (FK cascade), assignmentId (FK cascade), missionId (FK cascade, the pinned version), lineageId (copied), learnerId, version, prUrl (normalised), explanation (50 to 4000 chars), submittedAt. Unique `(assignmentId, lineageId, version)`.
- `MissionDecision`: orgId, evidenceId (unique, FK cascade), reviewerId, outcome `ACCEPTED | REVISION_REQUESTED`, reason (required, at least 10 chars, for a revision), criteria JSON `[{criterionId, met, note}]`, decidedAt.

Rollback: drop `MissionDecision`, then `MissionEvidence`. No existing table changes.

## Rules (domain `src/lib/domain/mission-evidence.ts`)

- Submit: caller owns the assignment in the same org; mission is on the assignment's path; PR URL is `https://github.com/<repo.location>/pull/<n>`; repository must be a GitHub repository. New chain needs a PUBLISHED mission. A new version only after a revision request; refused while one is pending or after acceptance.
- Decide: every criterion of the pinned mission version is marked exactly once; accepting needs every required criterion met; only the latest version of a chain can be decided; at most one decision per version (explicit check plus the unique index for races).
- Audit `mission.evidence_submitted` and `mission.evidence_decided`, and an in-app notification (mentor on submit, learner on decision), in the same transaction as the write.
- No scores, no ranking. The decision is per criterion met or not met, with notes.

## Not done

- PR existence and authorship are not checked against GitHub (needs the App token path from L2-18). The URL is checked for the right repository only.
- No email notification; in-app only.
