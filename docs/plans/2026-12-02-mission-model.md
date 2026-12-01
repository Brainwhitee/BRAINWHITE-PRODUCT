# Mission model (L2-13, L2-14, L2-21 criteria part)

Date: 2026-12-02. Scope: PR1 to PR3 of lane A (schema and domain, manager UI, publish/archive/versioning). Assignment, pinning on assignment, evidence and mentor decisions come later and are out of scope here.

## Goal

A manager defines a mission for ONE service (one repository): one real learner task, a rubric, a mentor and an owner. Publishing pins the repository's analysed commit and freezes that version. Editing a published mission creates a new version, so what a learner already took never changes.

## Why a new model and not LearningPath/Task

| Need | LearningPath | Task | Verdict |
|---|---|---|---|
| Org scope, status, version int | has all three | none | The path `version` is a counter on a mutable row. `Assignment.pathVersion` records a number, but the sections and items under it are edited in place, so no old version can be reproduced. |
| Immutable published version | no | no | Not satisfiable by extending: it needs one row per version. Changing LearningPath to that shape would rewrite every path query and the existing assignment flow. |
| Source commit pin | no | no | New column. |
| One repository | no (a path spans modules) | `repoId` without FK | Service scope must be a hard FK. |
| Rubric | no | `acceptance` JSON text only | New child table (per-criterion `required`). |
| Mentor, owner | no (`createdBy`) | `reviewerId` (no FK) | Needed on the mission itself. |

Reuse:

- `Repository` (FK, cascade) gives the service scope and `lastSyncedSha`, the commit pinned at publish.
- `LearningPath` is an optional link (`pathId`, set null on delete) to the lesson path a learner works through. It is referenced, not copied. A later PR that pins a path version on assignment owns the path snapshot problem.
- `Task` is NOT linked now. The mission holds the task text (title, description, acceptance). At assignment time (later ticket, L2-15) a `Task` row is created from the pinned mission version, which keeps GitHub issue fields on `Task` where they already live.
- `User` for owner and mentor, validated through the existing `orgMentorOrNull` helper (plain string ids, same convention as `Assignment.mentorId`).
- Audit through `audit()` in the server actions, permissions through `rbac.ts`.

## Schema

`Mission` is one row per version. Versions of the same mission share `lineageId` (the id of version 1).

```
Mission
  id, orgId (FK Organisation, cascade), lineageId, version Int (>=1, default 1)
  status      DRAFT | PUBLISHED | ARCHIVED   (string, like every other status column)
  repoId      FK Repository (cascade)         -- the ONE service scope
  pathId      FK LearningPath? (set null)
  ownerId     User id (creator, accountable manager)
  mentorId    User id
  title
  taskTitle, taskDescription, taskAcceptance (JSON string list, as Task.acceptance)
  sourceSha   String?  -- repo.lastSyncedSha at publish, null while DRAFT
  publishedAt DateTime?, publishedById String?
  createdAt, updatedAt
  @@unique([lineageId, version])
  @@index([orgId, status]) @@index([orgId, repoId]) @@index([repoId]) @@index([pathId])

MissionCriterion
  id, orgId, missionId (FK Mission, cascade), text, required Boolean default true, order Int
  @@index([missionId]) @@index([orgId])
```

Invariants (domain enforced, tested):

1. Every referenced id (repo, path, mentor) belongs to the caller's org. Cross-org refs are rejected as "not found".
2. Only DRAFT rows are editable. PUBLISHED and ARCHIVED rows are immutable.
3. `@@unique([lineageId, version])` makes concurrent version creation fail for the loser instead of duplicating a version.
4. Publish (PR3) requires: repo exists, mentor active and in org, at least one required criterion, a task title and description, a non-null `lastSyncedSha` on the repository.
5. Revising a PUBLISHED mission (PR3) creates a new DRAFT row with `version = max + 1` in the same lineage, copying task and criteria. Publishing it archives the previous PUBLISHED version of that lineage in the same transaction. Archived versions stay readable, which is what a learner pinned to them needs.

Version bump semantics (as built in PR3): the integer is assigned when a draft row is created (1 for a new mission, highest + 1 for a revision), not at publish. A concurrent second revision loses on `@@unique([lineageId, version])` or on the "a draft already exists" check, so there is never a duplicate version number or two open drafts. Publishing a draft publishes exactly the version number it already has. Domain functions: `publishMission`, `archiveMission`, `reviseMission`, `listVersions`; the server action `missionLifecycle` writes the audit entries `mission.published` (target `id:vN:sha`), `mission.archived`, `mission.revised`.

Status model note: the brief asks for exactly DRAFT, PUBLISHED, ARCHIVED, so a superseded version is ARCHIVED. "Not assignable" is the meaning of ARCHIVED, readable history is kept.

## Migration

Additive only: two `CREATE TABLE`, indexes, foreign keys. No existing table is altered in the database (Prisma back-relations add no columns). Rollback: drop the two tables (no other table references them). Applied only to the local test database in this work; production application is a founder step.

Repository FK is `ON DELETE RESTRICT` (unlike other repository-owned tables), so a repository that has any mission cannot be deleted and published versions cannot disappear under learners. `disconnectRepository` (`src/lib/domain/repo-disconnect.ts`) checks first and shows a clear message on the repository page; the foreign key is the backstop for a race. Deleting a whole organisation still works (tested).

Publish safety (security review): `publishMission` validates a snapshot of the draft, then flips the status with `updatedAt` in the `updateMany` guard. Any draft edit bumps `updatedAt`, so an edit that lands between validation and the flip makes the flip match nothing and the publish returns a conflict. Audit entries for publish, archive and revise are written inside the same transaction as the change, so a published mission always has its audit row.

## Permissions (rbac.ts)

- `missions:manage`: OWNER, MANAGER (create, edit draft, publish, archive).
- `missions:view`: OWNER, MANAGER, MENTOR.
- Learner access to a published mission comes with assignment (later).

## Layers touched

| Layer | PR1 | PR2 | PR3 |
|---|---|---|---|
| Schema, migration | yes | | |
| Domain `src/lib/domain/missions.ts` | create, update draft, get, list | | publish, archive, revise |
| rbac | yes | | |
| Server actions `src/app/missions/actions.ts`, audit | | create, update | publish, archive, revise |
| UI `/missions`, `/missions/new`, `/missions/[id]` | | list, editor | status controls, version history |
| Env vars | none | none | none |

## Prefill from the graph (PR2, optional)

`suggestPath` yields a path, not a task, so PR2 does not generate a task. If cheap, the editor offers an existing path from the same org via `pathId`. No generated content is saved without the manager pressing save.

## Out of scope

Assignment and pinning on assignment, invitation, evidence, mentor decisions, learner view, freshness diff, multi-repo missions.
