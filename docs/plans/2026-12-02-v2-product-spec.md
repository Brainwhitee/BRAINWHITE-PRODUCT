# Brainwhite V2 product spec (for founder review)

Date: 2026-12-02. Status: draft, docs only. Source: docs/plans/2026-11-19-layer-2-strategy.md (sections 5, 6, 10) and tickets L2-01 to L2-36, checked against origin/master at 92ecfe1 and the open PRs. "V2" here means the strategy's Layer 2: the ownership workflow built on the existing code-intelligence base.

## One-line product

From unfamiliar code to your first independently delivered change: a manager publishes a mission for one service, a learner works through it and submits a real PR plus an explanation, and a mentor accepts it against a rubric.

## What V2 is not (this version)

Cloud IDE, autonomous coding, LMS marketplace, public leaderboards, employee rankings, multi-repo missions, SAML, other Git providers. Each is deferred until a pilot asks for it.

## Screens per role

Status key: EXISTS (on master, code-read or exercised), IN PR (open, unmerged), MISSING.

### Owner

| Screen | Purpose | Status |
|---|---|---|
| Sign up, verify email, log in | Account and session | EXISTS. OAuth linking hardening in #20, login/signup split in #15 (draft). |
| Connect GitHub and pick repositories | Install the GitHub App, choose which repos are read | EXISTS for install and callback. MISSING: repository picker after install. |
| Repository import status | Show queued, running, failed, retry | IN PR (#24, #26, #27 durable jobs; #27 is draft). MISSING: operator list of failed jobs. |
| Data handling panel | Show what is read, stored and sent to AI services | MISSING (L2-02, L2-07 prerequisite: storage and retention facts). |
| First-run checklist | Tell a new Owner the next step (connect, pick service, invite mentor, invite learner) | MISSING. A new Owner sees zeros today (UX audit). |
| Team and invites | Invite, revoke, resend, role change | EXISTS. Known defect: Copy Link builds the URL from the stored token hash, so the link should not accept (needs confirming). Mentor choice is dropped for new joiners. |

### Manager

| Screen | Purpose | Status |
|---|---|---|
| Learning paths and tasks | Build, publish, assign | EXISTS. Cross-org id checks in #30. |
| Service scope | Name the service, its repo, owner and mentor | MISSING (L2-13). |
| Mission draft and review | Generate a draft from the graph, edit sources and rubric, publish | PARTIAL: `createSuggestedPath` drafts a path from the graph. MISSING: mission with one real task, rubric, versioning (L2-14). |
| Assign and activate | Pin mission version and source commit, invite learner and mentor | PARTIAL: `assignPath`. MISSING: pinning, mentor kept on invitation (needs migration). |
| Outcome summary | First accepted contribution, blockers, mentor minutes, learner confidence, shareable privately | MISSING (L2-23, L2-28). Reports exist but are not outcome-based. |
| Freshness review | Show what changed in the source since publishing | MISSING (L2-24). |

### Mentor

| Screen | Purpose | Status |
|---|---|---|
| Review queue | Blockers and submitted evidence in one place | MISSING. Mentors get the manager dashboard; `Notification` rows are written and no screen reads them. |
| Review and decision | Inspect PR and learner explanation, accept or request changes against the rubric, record reason | MISSING (L2-21, L2-22). `reviewTask` exists as a manual approve/changes action without rubric or evidence. |
| Feedback notes | Private or shared notes | EXISTS (`addFeedback`). |

### Learner

| Screen | Purpose | Status |
|---|---|---|
| Accept invite | Create account, land on the mission | EXISTS, with the defects above. |
| Next step page | One clear "what to do next", setup checks | MISSING (L2-16). `/learn` redirects to connect-GitHub first. |
| Code lessons and chat | Read cited code, ask grounded questions | EXISTS (three-pane workspace, citations with file and line). MISSING: analysed commit shown, explicit uncertainty and escalate-to-mentor (L2-17), mobile layout. |
| Task and PR | Link a real issue, track the PR | EXISTS. Known defect: fake issue numbers are generated when GitHub issue creation fails (`issues.ts`). |
| Evidence submission | PR link plus a short explanation of design and test decisions | MISSING (L2-19). |
| Blocker | Ask for help, reach a mentor | PARTIAL: `setBlocked` notifies the mentor in-app only; no email. |

## What exists today, in one paragraph

Organisations, roles, GitHub App sync, knowledge graph with parsing for JS, TS, TSX, Python and Java, Postgres retrieval, learner chat with citations, paths, tasks, PR tracking with a heuristic score, mentor feedback, weekly and final reports, audit log. In open PRs: durable jobs and cron (#24 to #27), auth linking (#20), public form hardening (#21), copy corrections (#23), cross-org id checks (#30). Nothing in the mission, evidence and mentor-acceptance loop exists, and that loop is the differentiator.

## Milestone order

Follows the strategy's critical path (01, then 05/06/07, then 08/09, then 13/14/15, then 16/18/19, then 21/22, then 23, then 29/30, then 33/36), adjusted for what is already built.

1. **M0, truth (mostly founder work).** Merge the open PRs in the order in STATE.md, then run the pilot protocol and interviews (L2-01 to L2-04). Gate: five qualified conversations, a baseline protocol, copy matching the code.
2. **M1, reliable foundation.** Finish jobs (webhook push through jobs, L2-09 inbox), private object storage (L2-07, needs a provider decision), tenant regression suite (L2-10), retrieval benchmark of 50 questions (L2-11), restore exercise (L2-12). Gate: restart, retry, revocation and cross-org tests pass on staging.
3. **M2, first contribution.** Service scope and mission model (L2-13), mission draft and review (L2-14), activation with invite (L2-15), learner next-step page and setup checks (L2-16), citations with commit and uncertainty (L2-17), real issue linking without invented numbers (L2-18), evidence submission (L2-19), blocker to mentor loop with email (L2-20). Gate: two fixture journeys and one consented real flow, no simulated success.
4. **M3, trusted ownership.** Rubric and decision persistence (L2-21), mentor review screen (L2-22), outcome baseline and manager report (L2-23). Freshness and cohort reuse (L2-24, L2-25) after the first accepted contribution.
5. **M4, commercial.** Instrumentation (L2-27), then entitlements and checkout (L2-29, L2-30) only after a pilot agrees to pay. Referral and support tooling follow evidence.
6. **M5, decide.** Evaluate five pilots against the section 9 thresholds, then go, narrow or stop.

Earliest useful pilot slice, per the strategy: M0, the M1 blockers (jobs, storage, tenant tests), and M2 with manual evidence review and a scoped paid pilot. Billing, referral and cohort features do not gate it.

## Cheap fixes that raise pilot odds before M2

From the UX audit (docs/growth/ux-audit.md), each one small PR: invite Copy Link and mentor kept on invitation; `/connect-github` dead end for candidates when GitHub sign-in is not configured; Owner first-run checklist; mentor inbox reading `Notification`; remove invented issue numbers.

## Decisions needed from the founder

1. Object storage provider (L2-07): Vercel Blob, S3 or Supabase Storage. It adds a paid service.
2. Whether OAuth login may create a workspace for an unknown verified email (current behaviour, #20), or must refuse.
3. Whether an AI key on a paid tier is available for customer code (free tiers may use content to improve provider products).
4. Whether to keep Cloudflare Workers builds (fails on every PR; not the deploy target?).
5. Pilot offer: free guided evaluation then a fixed paid pilot, price still an illustrative experiment.
6. Who the first five design partners are. No outreach has been sent.

## Open risks

The thesis is untested. Retrieval trust is unmeasured. Generic AI assistants may remove the pain first. There is one founder, so support time decides margin. Production needs migrations and secrets only the founder can apply (STATE.md, "Needs founder").
