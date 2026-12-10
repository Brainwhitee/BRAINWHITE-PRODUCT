# Layer 2 ticket backlog

Companion strategy: [product analysis and business model](2026-11-19-layer-2-strategy.md). All tickets are proposed and locally documented, not created in GitHub/Linear. Status: Backlog. Scope and dependencies take precedence over numbering.

Paths are relative to `BRAINWHITE-PRODUCT`. Paths marked “new” are proposed. Migration filenames are assigned at implementation time; never edit an applied migration. Add schema migrations, `.env.example` and readiness updates wherever the ticket introduces persistence or configuration. Each ticket below is a bounded unit; split before execution if it requires more than three focused sessions or substantial cross-system work.

Shared verification: persisted behavior must survive refresh/restart; server validation, session, role and tenant checks must pass. Run the complete AGENTS.md suite for implementation PRs. Use isolated real Postgres for DB tests and third-party boundary fixtures for deterministic network cases. Tests listed below are required evidence, not tests claimed to exist today. Business/discovery tickets require real interview or measurement evidence rather than code tests.

## M0 — Establish truth

### L2-01 — Publish capability and promise register
Priority P0 · Size S · Owner implementer · Depends none.

Files: `docs/PRODUCTION_READINESS.md`, `README.md`, new `docs/CAPABILITIES.md`.
Action: inventory code and deployed evidence for every public claim; mark verified, present-but-unverified or planned. Trace retention, parser languages, SSO, billing, sync, AI use and enterprise claims. Avoid copying old audit conclusions because the code has evolved.
Verify: map every pricing/security claim to a file and reproducible check; review discrepancies against schema and current routes.
Done: one authoritative supported-scope register, explicit unresolved claims and exact required checks; no invented certifications or outcome percentages.

### L2-02 — Align public copy with supported scope
Priority P0 · Size S · Owner implementer · Depends 01.

Files: `src/app/pricing/page.tsx`, `src/components/pricing/pricing-section.tsx`, `src/app/security/page.tsx`; split additional pages into a follow-up if needed.
Action: correct promises according to the register and distinguish available from planned offers. Avoid changing contractual promises to existing customers without founder review.
Verify: search for unsupported numerical/security/language claims; browser review at mobile and desktop widths; lint/typecheck/build.
Done: targeted pages describe evidenced behavior and usable calls to action; unknown capabilities are not sold as delivered.

### L2-03 — Qualify design partners and baseline protocol
Priority P0 · Size S · Owner founder with implementer preparing materials · Depends none.

Files: new `docs/research/layer-2-discovery.md` and `docs/research/layer-2-pilot-protocol.md`.
Action: prepare interview guide and consent/baseline fields; founder conducts at least five qualified interviews and records anonymised evidence. Avoid promising measured savings before observation.
Verify: each record names segment, actual trigger, current workflow, task class, mentor burden, buying authority and next step; distinguish missing values.
Done: five eligible pilot candidates or a documented segment change; each accepted pilot has learner, mentor, comparable outcome definition and access consent.

### L2-04 — Test pricing comprehension and willingness to pay
Priority P1 · Size S · Owner founder · Depends 03.

Files: new `docs/research/layer-2-pricing.md`.
Action: compare seat and service/mission written offers with qualified buyers; record acceptance, objections, capacity expectations and support assumptions. Avoid treating compliments as purchase intent.
Verify: retain dated offer versions and anonymised responses; check that buyers can explain the billing unit and cap.
Done: selected pilot offer with at least three explicit purchase decisions, including refusals; recurring pricing remains provisional until reuse is demonstrated.

## M1 — Reliable private foundation

### L2-05 — Durable job persistence and claim rules
Priority P0 · Size M · Owner implementer · Depends 01.

Files: `prisma/schema.prisma`, new `src/lib/domain/jobs.ts`, new `src/lib/domain/jobs.test.ts`, additive migration.
Action: add tenant-scoped jobs with payload version, unique idempotency key, lease, attempt count, next attempt, progress and terminal states. Claim atomically and support bounded retries. Avoid a RUNNING flag without ownership/lease semantics.
Verify: concurrent claims, duplicate enqueue, expired lease takeover and retry-limit tests on Postgres.
Done: only one active claim per job; retries do not duplicate committed effects; failed jobs remain inspectable.

### L2-06 — Execute jobs on a durable runner
Priority P0 · Size M · Owner implementer · Depends 05.

Files: new `src/lib/jobs/runner.ts`, new `src/app/api/jobs/route.ts` if required by chosen runner, `.env.example`, `docs/PRODUCTION_READINESS.md`.
Action: select a managed durable runtime compatible with Vercel; document limits/cost and implement authenticated execution, leases, backoff and terminal failure handling. Avoid executing long imports solely inside cron or request callbacks.
Verify: terminate execution midway and prove recovery from persisted state without browser traffic; invalid runner authentication is rejected.
Done: a staged import survives interruption and reaches a truthful terminal state; operator can retry safely.

### L2-07 — Private object storage
Priority P0 · Size M · Owner implementer · Depends 01.

Files: `src/lib/storage.ts`, `src/app/paths/actions.ts`, `src/app/api/handouts/[id]/route.ts`, new `src/lib/storage.test.ts`.
Action: replace local production writes with private object storage; enforce server-side size/type constraints and tenant-scoped keys; preserve authenticated downloads and plan old-file migration. Avoid public permanent URLs.
Verify: upload/download, cross-org denial, expired access, provider failure, persistence across restart and deletion tests.
Done: supported uploads are durable and private; failures are visible; existing metadata remains usable or explicitly marked unavailable.

### L2-08 — Route sync and schedules through jobs
Priority P0 · Size M · Owner implementer · Depends 05,06.

Files: `src/app/actions.ts`, `src/app/api/github/webhook/route.ts`, `src/instrumentation-node.ts`, `src/lib/domain/reports.ts`.
Action: enqueue sync/report/reminder work and expose persisted progress. Retain only intentionally dev-scoped timer behavior. Avoid silently enqueuing repeated emails or reports.
Verify: manual sync, scheduled report and opt-in push sync after restart; duplicate schedule tick produces one logical effect.
Done: production critical work does not depend on `void syncRepository`, `setInterval` or request lifetime; jobs have clear operator recovery.

### L2-09 — Webhook inbox and installation lifecycle
Priority P0 · Size M · Owner implementer · Depends 05,08.

Files: `src/app/api/github/webhook/route.ts`, `src/lib/domain/github-app.ts`, `src/app/api/github/app/callback/route.ts`, schema/migration, new webhook tests.
Action: persist delivery IDs, validate signatures and JSON, map install/repository to permitted organisation records, handle revocation and enqueue processing. Avoid assuming repository name alone establishes tenant authority.
Verify: duplicate, malformed, reordered and invalid-signature deliveries; revoked app and wrong-installation access; controlled real install on staging.
Done: duplicates have one effect, invalid events cannot mutate data, revoked access stops new retrieval/sync, valid installed repositories continue working.

### L2-10 — Tenant and permission regression coverage
Priority P0 · Size M · Owner implementer · Depends 01.

Files: `src/lib/domain/slides.ts`, `src/app/api/diagrams/route.ts`, `src/lib/domain/graph-access.test.ts`, new `tests/tenant-boundaries.test.ts`.
Action: verify current slides/diagrams/graph/handout/report paths and fix proven leaks; use session/role/org at boundaries. Avoid treating stale audit findings as automatically still present.
Verify: real-DB tests for each affected role and two organisations, including guessed IDs and repository restrictions.
Done: all inspected protected resources deny unauthorised reads and writes; findings and any separate fixes are recorded with evidence.

### L2-11 — Retrieval trust benchmark
Priority P0 · Size M · Owner implementer · Depends 01,10.

Files: `scripts/eval-retrieval.ts`, `scripts/eval-retrieval-db.ts`, new `scripts/fixtures/retrieval/ownership-questions.json`, `src/lib/domain/retrieve.ts` only if evidence requires changes.
Action: establish 50 labelled questions across supported source flows, missing evidence and access restrictions. Measure citation correctness/relevance/latency/cost before choosing vector infrastructure.
Verify: run `npm run eval:retrieval` and `npm run eval:retrieval-db` against the isolated fixture database; record question-level results and configuration.
Done: reproducible baseline, at least 90% citation correctness on supported cases and zero access leaks; shortcomings have explicit follow-up tickets.

### L2-12 — Data lifecycle and restore exercise
Priority P0 · Size M · Owner implementer/founder policy input · Depends 07,10.

Files: new `src/lib/domain/data-lifecycle.ts`, new `scripts/verify-restore.ts`, `src/app/privacy/page.tsx`, new `docs/DATA_LIFECYCLE.md`.
Action: document retained source/derived data/provider use; implement scoped export/deletion and test database/object restoration. Split export UI into a follow-up if it exceeds scope. Avoid deletion that leaves chunks or private uploads orphaned.
Verify: exported fixture belongs only to requesting org; deletion removes searchable/accessible derived data; restore isolated backup and compare expected record/object counts.
Done: actual retention and backup deletion windows are explicit; restore evidence exists; user can request/export/delete through an authenticated documented path.

## M2 — First contribution

### L2-13 — Mission and service scope model
Priority P0 · Size M · Owner implementer · Depends 05,10.

Files: `prisma/schema.prisma`, new `src/lib/domain/missions.ts`, new `src/lib/domain/missions.test.ts`, additive migration.
Action: reference existing repository/module/path/task/assignment entities; add bounded service scope, mission draft/publish state and immutable versions. Avoid duplicating the entire onboarding model.
Verify: valid publish/assign, invalid mixed-org references, missing task/rubric and concurrent version publication on real DB.
Done: a published mission identifies source commit, path, task, mentor rubric and tenant; assignment pins the published version.

### L2-14 — Manager mission draft and review
Priority P0 · Size M · Owner implementer · Depends 11,13.

Files: new `src/app/missions/page.tsx`, new `src/app/missions/actions.ts`, `src/lib/domain/path-suggest.ts`, new `src/components/missions/mission-editor.tsx`.
Action: generate or manually author a bounded draft from selected source/task; let managers inspect citations and edit before publishing. Follow existing UI primitives and repository design rules.
Verify: manager creates/edits/publishes, wrong role is denied, provider unavailable permits honest manual authoring; saved edits survive restart.
Done: no generated content is assigned without review; unsupported or missing source is visible; one mission can be published without founder database edits.

### L2-15 — Assignment activation and invitation
Priority P0 · Size M · Owner implementer · Depends 13,14.

Files: `src/lib/domain/assign.ts`, `src/app/people/actions.ts`, `src/app/invite/[token]/page.tsx`, new `tests/mission-invite.test.ts`.
Action: attach a mission version through existing assignment/invitation flows, mentor, start and due expectations. Avoid creating a second account or assignment on retry.
Verify: new/existing learner invite, expired/reused token, wrong-org acceptance, email failure and repeated activation.
Done: invited learner lands on the correct mission; membership and version are persisted once; delivery errors are actionable.

### L2-16 — Learner next-step and setup checks
Priority P0 · Size M · Owner implementer · Depends 15.

Files: `src/app/learn/page.tsx`, `src/app/learn/[assignmentId]/page.tsx`, `src/app/learn/actions.ts`, new `src/components/learning/setup-checklist.tsx`.
Action: show goal, next action, prerequisites, setup status and mentor escalation. Keep existing three-pane content workspace; do not redesign every learning screen.
Verify: fresh, returning, blocked and completed learner states; keyboard/mobile walkthrough; persistence and cross-org tests.
Done: learner can start and resume the right step and identify who can unblock them without guessing.

### L2-17 — Versioned citations and uncertainty
Priority P0 · Size M · Owner implementer · Depends 11,13.

Files: `src/app/api/chat/route.ts`, `src/lib/domain/chat-prompt.ts`, `src/lib/domain/retrieve.ts`, existing chat renderer located during implementation.
Action: return analysed commit/source freshness with citations; distinguish missing context from supported answers and offer escalation. Avoid inventing confidence percentages.
Verify: relevant, absent, stale, deleted and forbidden-source question fixtures; clickable citations open correct permitted content.
Done: all cited answers identify the relevant source version; unsupported claims are not presented as established facts; access checks precede provider calls.

### L2-18 — Real issue and contribution linking
Priority P0 · Size M · Owner implementer · Depends 09,15.

Files: `src/lib/domain/issues.ts`, `src/lib/domain/github.ts`, `src/app/tasks/actions.ts`, `src/app/tasks/[id]/page.tsx`.
Action: reuse existing task/issue/PR lifecycle for missions and validate repository/learner association. Avoid treating an unrelated merged PR as completion.
Verify: issue create/link, PR open/update/merge, duplicate and reordered webhook, unrelated author/repository and failed GitHub call.
Done: a real permitted PR is linked to the assigned task with truthful lifecycle state; merge produces evidence, not automatic readiness acceptance.

### L2-19 — Learner evidence submission
Priority P0 · Size M · Owner implementer · Depends 13,18.

Files: schema/migration, new `src/lib/domain/evidence.ts`, new `src/app/learn/[assignmentId]/evidence/page.tsx`, new evidence actions/tests.
Action: capture PR/source version, test evidence, learner explanation and self-identified uncertainty as a versioned submission. Reuse private storage for attachments.
Verify: submit/revise/refresh, wrong learner/org, missing required evidence, duplicate submission and inaccessible PR.
Done: mentor receives a reproducible submission; revisions do not overwrite an already reviewed evidence version.

### L2-20 — Blocker and mentor escalation loop
Priority P1 · Size M · Owner implementer · Depends 15,16.

Files: schema/migration, new `src/lib/domain/blockers.ts`, new `src/app/mentor/page.tsx`, existing notification helper in `src/lib/mailer.ts`.
Action: learner records blocker, requests help and sees response; mentor resolves or asks for clarification. Deduplicate notifications and limit frequency.
Verify: open/respond/resolve/reopen, repeated request, delivery failure and role/org boundaries.
Done: blocker history, responsible mentor and resolution persist; learner has a visible route forward when AI cannot help.

## M3 — Trusted ownership

### L2-21 — Rubric and mentor decision persistence
Priority P0 · Size M · Owner implementer · Depends 19.

Files: schema/migration, new `src/lib/domain/mentor-decisions.ts`, new `src/lib/domain/mentor-decisions.test.ts`.
Action: version a service-specific rubric covering code-flow explanation, testing, safe change and escalation; record accept/request-revision with reasons and evidence reference. Avoid a universal AI competence score.
Verify: authorised decision, missing rationale, stale evidence, concurrent decisions and reversed acceptance.
Done: only permitted mentor/manager decides; decision history remains auditable and updated evidence requires an explicit review.

### L2-22 — Focused mentor review experience
Priority P0 · Size M · Owner implementer · Depends 20,21.

Files: `src/app/mentor/page.tsx`, new `src/app/mentor/[submissionId]/page.tsx`, new `src/app/mentor/actions.ts`.
Action: show submission, rubric, citations and learner questions; request revision or accept with concise reason. Avoid requiring mentors to review irrelevant activity logs.
Verify: each decision path, empty queue, provider unavailable, permission denial and learner-visible feedback on refresh.
Done: a mentor can complete a real review from the UI and the learner sees the decision and next action.

### L2-23 — Outcome baseline and manager report
Priority P0 · Size M · Owner implementer · Depends 03,21,22.

Files: schema/migration, `src/lib/domain/metrics.ts`, `src/lib/domain/reports.ts`, `src/app/dashboard/page.tsx`.
Action: measure first accepted and independently accepted contributions, mentor minutes, scope and baseline quality. Keep existing coaching telemetry separate from readiness decisions.
Verify: known fixture timestamps and denominators, missing baseline, no eligible learners, reopened acceptance and grounded narrative assertions.
Done: every outcome has provenance and sample count; absent data stays absent; no unsupported savings claim is generated.

### L2-24 — Mission freshness and impact review
Priority P1 · Size M · Owner implementer · Depends 08,13,17.

Files: `src/lib/analyser/incremental.ts`, new `src/lib/domain/mission-impact.ts`, `src/app/missions/actions.ts`, new impact tests.
Action: map changed/deleted source to mission references, create a review draft and let a manager publish updates. Avoid silently changing active assignments or accepted evidence.
Verify: relevant/irrelevant change, rename/deletion, full resync and already-published impact retry.
Done: affected missions show stale/review status and preserved old versions; irrelevant commits do not flood mentors.

### L2-25 — Reusable cohort and transfer workflow
Priority P1 · Size M · Owner implementer · Depends 15,24.

Files: `src/app/missions/actions.ts`, `src/lib/domain/assign.ts`, new `src/components/missions/reuse-dialog.tsx`, new reuse tests.
Action: reuse an approved mission for a new joiner/transfer, select current version and preview bulk assignments. Avoid transferring private notes or prior learner evidence.
Verify: single/bulk reuse, duplicate recipient, old version, wrong tenant and partial invitation failure.
Done: manager can start a second real mission with minimal reauthoring; each learner has separate progress and evidence.

### L2-26 — Reframe PR telemetry as coaching
Priority P1 · Size S · Owner implementer · Depends 21,23.

Files: `src/lib/domain/score.ts`, `src/lib/domain/metrics.ts`, `docs/REPORT_METRICS.md`, score display located during implementation.
Action: label heuristic inputs and limitations; prevent them automatically determining ownership acceptance. Avoid penalising context-dependent review rounds as definitive low ability.
Verify: fixtures for docs-only work, missing CI, large generated change and multiple review rounds; confirm reports keep acceptance separate.
Done: users can understand each signal and its limits; no heuristic score is presented as verified competence.

## M4 — Repeatable commercial product

### L2-27 — Product and cost instrumentation
Priority P1 · Size M · Owner implementer · Depends 05,13; start early after event contract is stable.

Files: new `src/lib/domain/product-events.ts`, `src/lib/ai.ts`, schema/migration, new event tests.
Action: record idempotent funnel events and actual model/job/storage cost units with tenant and mission references. Prevent private source or chat bodies entering analytics.
Verify: event dedupe, cost attribution, disabled optional analytics and sensitive-field rejection.
Done: activation/dropoff and cost per mission can be computed from persisted records with explicit unknown costs.

### L2-28 — Revocable private outcome summary
Priority P1 · Size M · Owner implementer · Depends 12,23.

Files: schema/migration, new `src/lib/domain/outcome-sharing.ts`, new `src/app/outcomes/[id]/page.tsx`, new share tests.
Action: manager previews/redacts an outcome summary and grants explicit expiring access. Require separate consent for public publication. Avoid including source or learner explanations by default.
Verify: preview, authorised recipient, expired/revoked grant, guessed ID, deleted org and redaction persistence.
Done: owner controls what is shared and with whom; revoked access fails immediately; no unreviewed public page is created.

### L2-29 — Entitlements and usage ledger
Priority P1 · Size M · Owner implementer · Depends 04,13,27.

Files: schema/migration, new `src/lib/domain/entitlements.ts`, new `src/lib/domain/usage.ts`, new entitlement tests.
Action: persist selected plan/allowance and atomic mission activation ledger; define capacity, pause and expiry behavior. Keep security/deletion functions available after expiry.
Verify: concurrent last-capacity activation, duplicate activation, failed transaction, plan change and blocked overage.
Done: allowance cannot be exceeded by racing requests; admins see exact capacity and must explicitly approve expansion.

### L2-30 — Checkout and billing reconciliation
Priority P1 · Size M · Owner implementer · Depends 29.

Files: new `src/app/settings/billing/page.tsx`, new `src/app/settings/billing/actions.ts`, new `src/app/api/billing/webhook/route.ts`, new `src/lib/domain/billing.ts`.
Action: integrate a provider appropriate to the business account/geography; use signed idempotent webhook handling and reconciliation. Never grant paid access based only on the checkout redirect.
Verify: provider sandbox successful/failed checkout, duplicate/reordered webhook, cancellation/refund and webhook outage recovery.
Done: subscription and entitlements match the provider; invoices/plan status are visible; existing pilot terms are honoured.

### L2-31 — Qualified referral tracking
Priority P2 · Size S · Owner implementer · Depends 28,30; execute only after positive pilot outcomes.

Files: new `src/lib/domain/referrals.ts`, new `src/app/settings/referrals/page.tsx`, schema/migration, referral tests.
Action: supply a user-copyable referral link and record attribution; optional capped credit after paid conversion. Avoid automatic emails, contact harvesting or uncapped rewards.
Verify: self-referral, duplicate domain, refund, multiple attribution claims and single reward credit.
Done: conversion attribution is auditable and reward expense bounded; voluntary and rewarded recommendations remain distinguishable.

### L2-32 — Account lifecycle and support operations
Priority P1 · Size M · Owner implementer/founder · Depends 08,12,29.

Files: new `src/app/settings/organisation/page.tsx`, new `docs/SUPPORT_RUNBOOK.md`, `docs/PRODUCTION_READINESS.md`.
Action: expose organisation timezone/report settings, account contact, cancellation/export/deletion links and failed-job support path. Define actual founder response expectations.
Verify: manager versus owner permissions, timezone schedule fixture, cancellation and export access after subscription expiry.
Done: customers can manage their lifecycle without undocumented database edits; operator can diagnose a failure from a safe correlation ID.

## M5 — Launch and learning

### L2-33 — Full role-based staging journey
Priority P0 · Size M · Owner implementer · Depends 07,09,16,17,18,22,23,30.

Files: new `tests/e2e/ownership-journey.spec.ts`, new `docs/verification/layer-2-release.md`, CI configuration as needed.
Action: run owner install, manager publish/invite, learner learning/PR/evidence, mentor revision/acceptance and manager billing/report journey. Use controlled external boundaries plus a consented real staging integration.
Verify: full AGENTS.md check suite, migration status, browser journey for all roles, mobile/keyboard, persistence, cross-org, provider outage and worker restart.
Done: reproducible evidence attached; no simulated success mistaken for real completion; failures block broad release until resolved.

### L2-34 — Evaluate five pilots and unit economics
Priority P0 · Size S · Owner founder with implementer measurement · Depends 03,04,23,27; guided evaluation may precede 30.

Files: new `docs/research/layer-2-pilot-results.md`.
Action: record all enrolled pilots, outcomes, baseline quality, support time, costs, offer decisions and recommendation intent. Avoid excluding failures from the denominator.
Verify: reconcile reports against persisted mission/evidence events and dated written offers; list missing observations.
Done: evaluate four completed missions, three purchase decisions accepting an offer and margin assumptions; state whether each strategy threshold passed, failed or remains unknown.

### L2-35 — Observe reuse and customer-approved story
Priority P1 · Size S · Owner founder · Depends 25,28,34.

Files: new `docs/research/layer-2-retention.md`, new `docs/research/layer-2-case-study.md`.
Action: follow the next eligible joiner/transfer for up to 60 days; request permission for one factual case study after success. Avoid presenting a customer without another onboarding event as a reuse failure.
Verify: eligible-event denominator, actual repeat mission, interview response, written publication consent and redaction review.
Done: evidence supports or rejects recurring service value; public story is approved or remains private; reward-driven referrals are labelled.

### L2-36 — Decide launch scope and next layer
Priority P0 · Size S · Owner founder with implementer evidence · Depends 33,34; broad recurring-value claims additionally require 35.

Files: new `docs/decisions/layer-2-launch.md`, `docs/PRODUCTION_READINESS.md`, follow-up tickets derived from evidence.
Action: choose go, narrow or stop broad expansion against strategy gates; document supported languages/repository scope, reliability, economics and remaining gaps. Avoid declaring completion solely because tickets are closed.
Verify: every required gate links to actual evidence; unresolved unknowns have an explicit limited-release treatment or blocking ticket.
Done: a reviewable launch decision with rollback/support owner and a focused next batch; no unsupported general-availability or outcome claim.

## Execution rules

Create a short implementation plan for two or three related tickets at a time with exact final files, migration and configuration impact, test commands, rollback, and completed evidence. Business experiment tickets need result artifacts, not ceremonial meetings. New UI work follows AGENTS.md's component discovery and minimalist design requirements. For each implemented feature trace UI → action/API → validation → auth/role/org → DB → jobs/integrations → readback UI before closing it.

Suggested ticket states: Backlog → Ready → In progress → Verification → Done. Use Blocked only for a specific unresolved dependency, credential or external condition. Definition of Ready: bounded scope, known dependencies, available fixture and testable acceptance. Definition of Done: the acceptance behavior is demonstrated, persisted, authorised, regression-checked and documented; closing a local ticket does not imply production rollout.
