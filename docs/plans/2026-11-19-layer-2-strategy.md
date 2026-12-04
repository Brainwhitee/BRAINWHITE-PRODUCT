# Brainwhite Layer 2: from code understanding to trusted engineering ownership

Planning date: 19 November 2026. Status: proposed strategy and executable local backlog; no external issues have been created. Companion: [ticket backlog](2026-11-19-layer-2-tickets.md).

## 1. Recommendation

Build Brainwhite around a specific customer outcome: **help an engineer safely take ownership of an unfamiliar service, with less mentor effort and evidence that the engineer understands the work.**

The initial purchase is onboarding. The recurring use cases are internal team transfers, new service ownership, contractor ramp-up, and learning after meaningful system changes. These are extensions of the same workflow, rather than separate products.

Proposed positioning: “From unfamiliar code to your first independently delivered change.” Sell the evidence and reduced coordination burden; code graphs, chat, and reports are the supporting mechanisms.

Layer terminology is an assumption: no explicit Layer 1/Layer 2 product specification was found in the inspected repository. Here, Layer 1 means the existing code intelligence and onboarding foundation. Layer 2 means the reliable, commercially complete ownership workflow built on it. Preserve existing Layer 1 work and reconcile this definition before implementation.

This is a differentiation hypothesis, not a claim of worldwide uniqueness. Comparable products already offer code understanding, documentation, AI context, and engineering measurement. The opportunity is the combination of service-specific learning, actual contribution, human verification, transparent economics, and reuse after initial onboarding.

## 2. What the repository supports today

This assessment inspected code and documentation; it did not run the application, test production, interview customers, or verify deployed credentials. “Present” means code exists, not that a production journey passed.

| Area | Repository evidence | Layer 2 implication |
|---|---|---|
| Product and architecture | `README.md`, `docs/ARCHITECTURE.md`, `prisma/schema.prisma` | An AI onboarding platform already spans organisations, roles, repositories, paths, assignments, tasks, PRs, mentor feedback, and reports. Extend this loop. |
| Code intelligence | `src/lib/analyser/parse.ts`, `edges.ts`, `pipeline.ts`, `incremental.ts`, `sync-plan.ts` | AST parsing and incremental-sync logic exist. The parser map lists JS, TS, TSX, Python, and Java; additional advertised languages need evidence. |
| Retrieval | `src/lib/domain/retrieve.ts`, `rank.ts`, graph endpoints | Retrieval already narrows in Postgres and applies ranking with graph context. The README's description of basic keyword search is stale; benchmark before replacing it with vectors. |
| GitHub access | `src/lib/domain/github-app.ts`, app callback, webhook route | GitHub App support exists. Do not create a duplicate integration; test installation lifecycle, revoked permissions, and tenant mapping. |
| Authentication | `auth.ts`, domain auth tests, OAuth routes, auth migrations | Verification/reset/session work exists. Validate complete flows rather than automatically replanning all authentication. |
| Background processing | `src/app/actions.ts` calls `void syncRepository`; webhook uses `after()`; `src/instrumentation-node.ts` uses `setInterval` | Durable jobs remain a launch requirement. Request-lifecycle extension is useful but is not durable delivery or recovery across crashes. |
| Uploads | `src/lib/storage.ts` writes under local `storage/` | Replace with private object storage before relying on uploads in serverless production. |
| Evaluation | `src/lib/domain/score.ts`, `metrics.ts` | Existing PR scores reward size, description length, test-file changes, CI and review patterns. These are coaching signals, not proof of competence. |
| Reporting | `metrics.ts`, `reports.ts`, `docs/REPORT_METRICS.md` | Grounded reports are a useful foundation. Add a measurable ownership outcome and baseline rather than a second reporting system. |
| Commercial readiness | Pricing UI advertises $47 annual-equivalent/$59 monthly per engineer, enterprise capabilities and broad claims | These are displayed offers, not verified billing/entitlements. Audit promises before selling them. |
| Documentation accuracy | README, old audit and newer readiness checklist disagree | Create an evidence-based capability register. The old audit incorrectly describes tests/migrations as absent today. |

Specific trust gap: pricing copy says source code is never stored permanently, while the schema includes code content on `File`. Review the exact ingestion, retention, deletion and provider flows before making any storage claim. Similarly, do not publish 75% improvement, SOC 2 status, SAML, private deployment or supported-language claims without supporting evidence. These are items to validate, not conclusions that the deployment has or lacks every capability.

## 3. Competitive research

Sources are public first-party pages checked during this planning session. Features and prices can change; vendor claims are not independent proof. No competitor product accounts were tested.

| Company | Public offer and commercial signal | What to learn | Brainwhite response |
|---|---|---|---|
| Swimm | Current homepage describes system intelligence, application delivery and AI operability built on a verified map; historical material describes personalised onboarding playlists. [Current offer](https://swimm.io/), [historical onboarding workflow](https://swimm.io/blog/how-swimm-uses-swimm) | Code-coupled learning is established; current positioning is broader than documentation. | Combine learning with a completed contribution and explicit mentor acceptance. Do not claim playlists or fresh code maps are unique. |
| Unblocked | Context across code, conversations, issues and docs, with developer Q&A, review and coding workflows. Pricing page lists $29/user/month billed annually, $35 monthly and a 21-day trial. [Product](https://getunblocked.com/), [pricing](https://getunblocked.com/pricing/) | Broad organisational context and existing-tool integration are strong alternatives to standalone code chat. | Focus on a structured route to independent contribution; integrate context sources only when pilots show a missing-information problem. |
| Greptile | Repository-aware review, custom context, cross-repo context and MCP. Current pricing lists free Starter with 50 credits and Pro at $1/credit without seat fees. [Pricing and included capabilities](https://www.greptile.com/pricing) | Review quality and usage economics are competitive categories. | Reuse GitHub review evidence; avoid building a general competitor to every AI review tool. |
| DX | Developer experience, productivity analytics, AI measurement and enablement. [Product](https://getdx.com/) | Leaders expect more than activity counts when assessing engineering improvement. | Offer narrow ownership outcomes with transparent denominators and mentor effort, rather than a generic engineering analytics suite. |
| Ona, formerly Gitpod | Official rebrand announcement describes autonomous engineering agents and sandboxed development environments. [Announcement](https://ona.com/stories/gitpod-is-now-ona) | Environments and agents can deliver changes quickly. | Verify human understanding even when an agent helps write the patch; link to an existing development environment rather than building cloud IDE infrastructure. |

Inference from these sources: a generic “chat with your codebase” offer is insufficient differentiation. A more defensible initial wedge is an auditable workflow that lets a technical leader confidently hand over a service. Competitors could copy visible features; durability must come from reliable workflow integration, customer-specific approved context, accumulated evaluation examples, and demonstrated outcomes.

## 4. Initial customer and purchasing trigger

Start with GitHub-first software companies with roughly 20–150 engineers, a supported JS/TS service, and an imminent onboarding or internal-transfer event. These size limits are targeting assumptions, not market facts.

- Buyer: engineering manager, Head of Engineering, or CTO accountable for ramp-up and mentor capacity.
- Champion: tech lead or mentor repeatedly explaining the same system.
- Daily user: a new hire, internal transferee or contractor learning an unfamiliar service.
- Trigger: at least one real learner starting soon, a willing mentor, and a service with suitably scoped starter tasks.
- Exclude initially: unsupported-language-only estates, air-gapped requirements, enterprise identity requirements that cannot yet be met, and organisations seeking automated employee rankings.

Customer job: “Give this engineer enough trusted context to deliver a real change, and show me where they still need support.”

Discovery questions: What happened with the last three joiners? When did each deliver an independently accepted change? How much mentor time was consumed? What access/setup blockers existed? What did the last onboarding tool fail to solve? Who can approve a paid pilot? What would justify renewing during a hiring slowdown?

Recruit five qualified design partners through the founder's network and direct outreach by the founder. Obtain permission before accessing repositories or publishing stories. A pilot must contain a real learner, named mentor, baseline, and intended commercial next step. Interviews and outreach are future work; none were performed for this document.

## 5. Complete user journey

### Owner: install and trust

Create organisation → connect selected GitHub repositories → see exactly what is read, stored and sent to AI services → watch durable import progress → select a service and mentor → invite a learner. Unsupported files, failed syncs and unavailable integrations must be visible and recoverable.

Proposed usability target: the owner configures a supported reference repository without founder help in a 15-minute session, excluding external installation approval and import processing. Measure those excluded delays separately.

### Manager: publish a mission

Select the service and role → choose a real starter issue → generate a draft mission → review sources, prerequisites and acceptance rubric → edit → publish → assign. Generated work remains draft until a manager accepts it. A mission contains a bounded learning path, one actual task, relevant code citations, test expectations, mentor and escalation route.

First scope: one service, one repository, one mission template, one learner. Multi-repo missions follow demonstrated demand.

### Learner: understand, contribute, explain

Open a clear “what to do next” page → complete setup checks → inspect the relevant code flow → ask grounded questions → complete a small task in the existing development tools → submit the PR → explain the key design and test decisions → receive mentor feedback. Marking a lesson complete is not the same as demonstrating readiness.

Answers show accessible source references and the analysed commit. Missing evidence results in an explicit uncertainty response and escalation option. Preserve notes and progress across refreshes and retries. All primary screens need loading, empty, error, success, keyboard and mobile states.

### Mentor: review the uncertain parts

Receive a focused queue containing blockers and submitted evidence → inspect code and learner explanation → request a specific revision or accept against a published rubric. Record reason, reviewer and evidence version. A mentor's human judgment remains explicit; the system does not turn review-round counts into an employee ranking.

### Manager: demonstrate value and reuse

See first accepted contribution, independently accepted contribution, unresolved blockers, mentor effort and learner confidence → approve a private outcome summary → reuse the mission for the next joiner or a service transfer. Refresh tasks and learning context when source changes materially.

### The reason to recommend

Target moment: “The new engineer delivered a change, explained why it works, and I did not have to repeat the whole architecture walkthrough.” Ask for feedback after this moment. Offer a customer-approved private summary the manager can share with another team; public case studies require separate consent and redaction.

## 6. Product scope and priorities

**P0: trust and first value.** Durable jobs; reliable private uploads; correct install/revocation; tenant isolation; accurate promises; recovery states; scoped mission; grounded sources; a real issue-to-PR-to-mentor-acceptance flow; baseline and outcome measurement.

**P1: repeat value and revenue.** Mission versions; freshness impact; cohort reuse; ownership evidence; private outcome sharing; measured pricing/entitlements; retention and support lifecycle.

**P2 after evidence.** Additional languages and repository providers, knowledge-source connectors, Slack/Teams workflows, SAML, multi-repo missions and enterprise deployment options. Promote only when qualified demand and delivery economics justify them.

Defer a cloud IDE, autonomous code-writing platform, generic LMS marketplace, public skills leaderboard, employee productivity rankings, and a general-purpose analytics warehouse. They dilute this outcome and are unnecessary for the first paid pilot.

## 7. Proposed business model

### Service ownership subscription

Charge for maintained service knowledge and a predictable allowance of active ownership missions, with free mentor/reviewer participation. This removes the incentive to restrict the colleagues who help onboarding succeed. Recurring value comes from keeping missions current and supporting transfers after hiring slows.

A maintained service is a customer-confirmed scope within a repository with an owner, tracked source version and published mission. Do not equate every generated module with a billable service. An active mission is a learner's explicitly activated assignment; previews, failed activation and mentor views are not billable. Terms, expiry, pauses and caps must be explicit before activation.

### Pricing experiments, not published prices

| Experiment | Proposed offer | Intended learning |
|---|---|---|
| Guided evaluation | One service, one learner, limited usage, time-boxed trial with no card | Can a qualified buyer reach a genuine accepted contribution? Trial duration should cover the customer's mission, initially up to 30 days. |
| Fixed paid pilot | Illustrative $500 for one scoped pilot, credited toward a subscription if purchased | Will the buyer pay for this outcome before broad rollout? Founder assistance is explicitly included and measured. |
| Core subscription | Illustrative $299/month, three maintained services and three simultaneously active missions; mentors/reviewers free | Is a service-and-mission allowance understandable and valuable? |
| Growth subscription | Illustrative $799/month, ten services and ten simultaneously active missions | Can larger teams reuse the workflow without high support cost? |
| Additional capacity | Explicit prepaid mission capacity, price tested after cost measurement; no automatic overage | Does expansion track useful work without bill surprises? |

All dollar figures are USD experiment anchors, not approved pricing, revenue forecasts or tax advice. Validate against the current advertised $47/$59 seat model. Keep existing customer agreements intact. For India prospects, quote an explicit local-currency offer after validating willingness to pay; do not assume a conversion rate or regional discount.

Test seat pricing versus service/mission pricing through comparable buyer interviews and written offers. Explain both on a single page. Prefer the model buyers can accurately restate and that supports contribution margin. Do not build several billing systems to run this test; manual pilot invoicing is adequate if commercial terms and access are reconciled.

Avoid pure pay-per-success pricing initially. Acceptance depends on task difficulty, access, reviewer availability and customer decisions; disputes would distract from product learning. Outcome data should justify the subscription, not automatically trigger a fee.

### Economics and controls

Contribution margin = revenue minus model calls, indexing/compute, storage, payment fees, and direct support/onboarding labour. Track cash cost and founder-support time separately. Illustrative Core case: $299 revenue minus $30 model cost, $15 compute/storage, $10 collection cost and $45 direct support = $199 contribution, or about 67%. These are assumptions, not measured costs. A stress case with $100 model use and $100 support plus the same other costs leaves $74, about 25%; therefore meter costs before allowing expansion.

Initial operating target: at least 60% contribution margin including direct support; aspiration after productisation: 75%. If pilots exceed cost caps, reduce repeated context, cache safely, narrow scope or adjust capacity and prices. Never hide uncertainty behind unlimited usage claims. Customer admins see allowances and approve capacity changes. Keep security and access deletion available regardless of payment status.

Illustrative customer value: if a team measures 15 mentor hours saved at its own $60/hour assumption, that is $900 of mentor capacity against $299. Do not add learner salary savings unless the customer can substantiate them, and do not describe capacity as realised cash savings.

## 8. Retention and referral system

1. After an accepted mission, suggest reusing it for another learner or adapting it for a transfer.
2. A code change identifies affected mission content; a manager reviews an update. Avoid notifying users for every irrelevant commit.
3. Repeated unanswered questions become draft context improvements for mentor review, with permission checks and redaction.
4. A manager approves a private outcome summary for internal sharing. Recipient access is authenticated or explicitly granted, expires and can be revoked.
5. Offer a referral invitation after a positive outcome. The user sends it themselves; no contact upload or automated outreach is required.
6. If rewards are tested, award capped credit only after the referred organisation completes a qualified paid conversion. Prevent self-referral, duplicate domains and refunds abuse. Rewards are secondary to a useful product.

Measure retained usage by eligible events: did a customer use Brainwhite for its next actual joiner/transfer? Low weekly learner activity between hiring events is not automatically churn. Also measure whether maintained service knowledge remains useful without active hiring. If it does not, test cohort packs rather than forcing a recurring subscription.

## 9. Metrics, instrumentation and pilot decisions

North-star candidate: **monthly missions accepted as independently completed by a mentor, with linked evidence.** Guardrails: task scope, evidence quality, learner confidence, mentor effort and reopened/reversed acceptance. A merged PR alone does not qualify.

| Measure | Definition | Initial decision threshold, not market benchmark |
|---|---|---|
| Setup success | Eligible organisations reaching a fresh indexed repository / eligible installation starts | At least 4 of 5 guided pilots; separately track unassisted setup |
| Mission activation | Learner opens a published assigned mission and completes the first meaningful step | At least 80% of invited eligible learners within 2 working days |
| First value | Assignment activation to mentor-accepted first contribution | Compare by task class with a recorded baseline; no fixed universal promise |
| Independent delivery | Mentor explicitly verifies contribution and learner explanation against rubric | At least 4 of 5 pilot organisations complete one mission |
| Mentor burden | Recorded direct help minutes per completed comparable mission | Directional 25% median improvement versus baseline; report sample and recall limitations |
| Answer trust | Evaluator rates citation correctness, relevance and unsupported assertions | At least 90% citation correctness on a fixed 50-question supported-repo set; zero access leaks |
| Commercial validation | Qualified pilots accepting a written paid offer | At least 3 of 5 after value is demonstrated |
| Repeat value | Customers using the product for their next eligible mission within a 60-day observation period | At least 3 of first 5 customers with an actual eligible event |
| Organic recommendation | Successful pilot buyers voluntarily offering a qualified introduction or recommending in feedback | At least 2 of 5; report paid/rewarded referrals separately |

Small pilot samples provide directional evidence, not causal proof. Recruit beyond the founder's closest contacts as soon as feasible. Report all eligible pilots, failures and exclusions. If no historical baseline exists, collect a prospective baseline or present raw outcomes without an improvement claim.

Record events with org, actor role, mission/version, timestamp, source commit and correlation ID: install_started/completed, import_queued/succeeded/failed, mission_published/activated, answer_evaluated, blocker_opened/resolved, evidence_submitted, mentor_decision, outcome_shared, repeat_mission_started and subscription_state_changed. Avoid raw source, chat bodies and private learner explanations in analytics.

## 10. Delivery milestones and dependency order

Use outcome gates, not calendar promises. Effort labels in the backlog describe bounded implementation sessions: S = one focused session; M = two or three; split anything larger. They are planning estimates to recalibrate after the first tickets, not commitments about human development time.

| Milestone | User-visible outcome | Tickets | Exit gate |
|---|---|---|---|
| M0: establish truth | Honest, testable scope and qualified pilot design | L2-01–04 | Capability register, supported fixture, pilot baseline protocol and offer hypothesis documented |
| M1: reliable private foundation | A customer can install, index, upload and recover safely | L2-05–12 | Restart/retry/revocation/cross-org evidence passes on staging; restore exercise recorded |
| M2: first contribution | Manager publishes; learner learns and submits real evidence | L2-13–20 | Two complete fixture journeys and one consented real pilot flow pass; no simulated success |
| M3: trusted ownership | Mentor accepts with evidence; manager sees justified outcomes | L2-21–26 | Rubric decisions, source versions, freshness and outcome metrics verified |
| M4: repeatable commercial product | Customer reuses, pays and shares safely | L2-27–32 | Reuse and billing reconciliation verified; pilot commercial thresholds evaluated |
| M5: launch and improve | Unassisted journey and repeat value justify expansion | L2-33–36 | Full role-based journey, support readiness and explicit go/narrow/stop decision |

Critical path: 01 → 05/06/07 → 08/09 → 13/14/15 → 16/18/19 → 21/22 → 23 → 29/30 → 33/36. Discovery and baseline work start early; independent tickets may be interleaved, but dependencies in the backlog govern implementation.

Earliest useful pilot slice: M0, required M1 blockers, and M2 plus manual evidence review and a clearly scoped paid pilot. Automated cohort, referral and subscription features should not delay learning from the first real contribution. A guided pilot does not qualify as a broad self-serve launch.

## 11. Technical design boundaries

Reuse Next.js, Prisma/Postgres, existing RBAC/auth, GitHub integration, paths, tasks, graph/retrieval, reports and audit helpers. No stack rewrite is justified by this plan.

Proposed additions, finalised per ticket: durable `Job` and webhook inbox records; versioned `Mission`/`MissionVersion`; `EvidenceSubmission` and `MentorDecision`; a service-scope record linked to existing repository/module data; `OutcomeBaseline`/measurement records; revocable share grants; billing account, entitlement, usage ledger and billing-event inbox. Existing assignments remain the learner identity/progress anchor. Avoid copying every existing task, path and PR into new tables.

Mission activation pins a published mission version and source commit. Accepted evidence references immutable or content-hashed snapshots with retention controls. A later source change creates an impact review, not a silent rewrite of accepted work. Missing or removed source produces a visible stale state.

Every new record has an explicit tenant relation or a validated chain to an org-scoped parent. Use compound uniqueness and indexes for actual access paths. Validate cross-record organisation consistency, not only individual IDs. Bound retrieval candidates, upload sizes and pagination. Test tenant and repository access before sending material to AI.

GitHub webhook → signature validation → durable inbox with unique delivery ID → acknowledged receipt → worker → org/install/repo validation → idempotent event processing → sync version → mission impact draft → audited publication. A durable worker must execute outside a short-lived web request; a status table and cron alone do not make arbitrary large imports safe. Select the smallest suitable managed runner after checking existing deployment constraints; document runtime limits, retries, leases and costs.

Roll out additive migrations first, old code compatibility second, new writes behind an organisation flag third. Backfill and verify counts before activating new reads. Roll back application flags/builds without destructive migration reversal. Take and test backups before migration; retain old learning paths during the transition.

## 12. Release, risk and support

- Reliability: duplicate deliveries, revoked tokens, long imports, worker death and provider outages need explicit retryable states and operator repair actions.
- Privacy: publish actual storage/provider/retention behavior; implement customer export/deletion and cascading derived-data deletion. Keep private learning evidence out of public shares.
- Trust: do not turn noisy PR heuristics or inactivity into employment judgments. Explain missing evidence, allow a learner response and record mentor overrides.
- Adoption: excessive manager setup can erase time savings. Measure setup effort and start with one reviewed template.
- Commercial: low hiring volume may weaken subscription retention. Test transfers and service upkeep; offer cohort packs if repeat need is episodic.
- Differentiation: a polished graph is easy to compare on features. Win on independently accepted contribution and demonstrable mentor effort reduction.
- Support: provide a real contact path, visible job status and correlation IDs. Set response commitments the founder can actually meet; no invented 24/7 SLA.

For implemented features, the repository definition of done applies: lint, typecheck, unit/integration tests, production build and migration status, plus browser walkthroughs for every affected role on a fresh isolated database. Include real database persistence, unauthenticated, wrong-role and cross-org checks. Third-party network calls can be controlled at the boundary. This planning-only change has not run those application checks and makes no claim that they pass.

Pilot go: reliable supported-scope journey, no access leaks, at least four completed pilot missions and three buyers accepting the written paid offer. Narrow: value exists only for one segment, language or task class—concentrate there. Stop broad expansion: founder intervention dominates, buyers cannot explain recurring value, or outcome measurement cannot establish useful benefit. In that case fix or reposition before building P2 features.

## 13. First execution batch

Complete L2-01 and L2-02 to establish accurate scope, and L2-03/L2-04 to prepare discovery and pricing evidence. Then implement M1's durable job foundation and upload storage before increasing traffic. Follow the ticket dependency graph; execute only two or three closely related tickets per implementation plan and attach test evidence to each.

The founder supplies customer introductions, business terms, real provider credentials through secure configuration, and actual customer consent. The implementer supplies verified software changes and evidence. No outreach, payments, public publishing, or production changes are authorised by the creation of this plan alone.
