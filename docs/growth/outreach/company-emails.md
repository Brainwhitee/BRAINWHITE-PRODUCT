Status: draft for founder review

DRAFT, never sent. Founder reviews and sends.

# Company-specific first-touch drafts

## Read this first

docs/growth/research/icp.md (dated 2026-12-01) lists 0 of 30 companies as verified. It records six companies that were checked and none qualified. The mandate asks for 30 personalised drafts. That is not possible without inventing facts, so this file has two drafts and a fill-in template.

| Company in icp.md | Usable here? | Reason (all from icp.md) |
|---|---|---|
| Linear | Draft 1, weak | Public job feed shows a Senior / Staff Fullstack Engineer role (TypeScript, React, GraphQL, PostgreSQL), published 2021-04-27 and still listed. It is probably an evergreen role. No headcount, no stated code host |
| Railway | Draft 2, weak | Careers page says "small, fully remote team". No roles visible, no headcount, no code host |
| PostHog | No | Careers page says "a company of 240+ people". Likely above the 150-engineer range. Excluded in icp.md |
| Vercel | No | Likely far above 150 engineers (icp.md calls this an inference, not sourced). Excluded |
| Dub | No | Benefits text only. No usable fact to personalise on |
| Cal.com | No | Page text had only a heading. No usable fact |

Every draft below carries the flag: **UNVERIFIED: re-check the hiring/why-now fact before sending.** Neither company is confirmed as GitHub-first or as having 20 to 150 engineers. Do not send either until you have checked both, or you have decided they are worth a try anyway. icp.md says "None of these is a recommendation to contact."

No person's name appears. Both drafts address a role title. Find the real recipient yourself, from the company's own public pages, and check how you may lawfully contact them (launch-checklist.md).

## Draft 1: Linear

**UNVERIFIED: re-check the hiring/why-now fact before sending.**
Fact used: public job feed (https://api.ashbyhq.com/posting-api/job-board/linear) lists a Senior / Staff Fullstack Engineer role using TypeScript, React, GraphQL and PostgreSQL. It has been listed since 2021-04-27, so it may not mean a hire is starting. Re-check the page, and check whether a newer role exists.

To: Head of Engineering (recipient to be found and checked by the founder)
Subject: Question about onboarding on your TypeScript services

> Hello,
>
> Your public job feed lists a Senior / Staff Fullstack Engineer role on a TypeScript and PostgreSQL stack. When someone like that joins, who walks them through the existing services, and how do you decide they can ship on their own?
>
> I'm building Brainwhite. It reads a GitHub repository, builds a code map and a learning path, and tracks the new engineer's first pull requests. I'm not selling anything yet. I'd like 20 minutes to hear how your last hire went.
>
> Proposed, founder to confirm: I can run a free, guided evaluation on one service with one engineer, after your written consent for repository access.
>
> [Founder name, role, contact address]
>
> Reply "no" and I won't write again.

About 105 words in the body.

## Draft 2: Railway

**UNVERIFIED: re-check the hiring/why-now fact before sending.**
Fact used: careers page (https://railway.com/careers) describes a "small, fully remote team". No role or hiring fact is recorded. This draft rests on a team-shape fact only, so it is the weakest of the set. If you cannot find a current engineering role, hold it back or send it as a pure research question.

To: Head of Engineering (recipient to be found and checked by the founder)
Subject: How do new engineers learn your codebase remotely?

> Hello,
>
> Your careers page describes a small, fully remote team. For a remote engineer starting on an unfamiliar service, who explains how it works, and how do you know they're ready to work alone?
>
> I'm building Brainwhite. It reads a GitHub repository, builds a code map and a learning path, and tracks the new engineer's first pull requests. I'm researching how teams handle this today and I'm not selling anything. Could I ask you three questions on a 20-minute call?
>
> Proposed, founder to confirm: a free, guided evaluation on one service, only with your written consent.
>
> [Founder name, role, contact address]
>
> Reply "no" and I won't write again.

About 105 words in the body.

## Template for verified companies

Use this once a company passes all three icp.md checks (stated engineer headcount, GitHub evidence, a current engineering role, each with a URL). Paste the three URLs into your log (launch-checklist.md).

Subject: Question about onboarding on [service or team]

> Hello,
>
> I saw [open role title, from the company's own page] on your careers page, and [GitHub fact, such as "your public GitHub organisation has active [language] repositories"]. When that person starts, who walks them through [service area], and how do you decide they can ship alone?
>
> I'm building Brainwhite. It reads a GitHub repository, builds a code map and a learning path, and tracks the new engineer's first pull requests. I'd like 20 minutes to hear how your last hire went. I'm not selling anything yet.
>
> Proposed, founder to confirm: a free, guided evaluation on one service, only with your written consent.
>
> [Founder name, role, contact address]
>
> Reply "no" and I won't write again.

## Claims these emails make, and whether the product backs them today

Checked against docs/ops/STATE.md, docs/plans/2026-11-19-layer-2-strategy.md section 2, prisma/schema.prisma and src/lib/analyser/parse.ts on 2026-12-01. "Present" means code exists. No production customer journey has been verified, and several fixes sit in open, unmerged pull requests (STATE.md "Open PRs").

| Claim in the email | Backed today? | Evidence |
|---|---|---|
| Reads a GitHub repository | Yes, in code | GitHub App support in src/lib/domain/github-app.ts. Production use depends on founder setup in STATE.md "Needs founder" |
| Builds a code map | Yes, in code | Parsing for JS, TS, TSX, Python, Java (parse.ts WASM map). Graph tables in schema.prisma |
| Builds a learning path | Yes, in code | `LearningPath`, `PathSection`, `PathItem`, path suggestion in `path-suggest.ts` |
| Tracks the new engineer's first pull requests | Yes, in code | `PullRequest` model, `processGithubEvent` in github.ts. PR score is a heuristic coaching signal. The task-to-issue link has a known defect (STATE.md "Next up" 6) |
| Free guided evaluation | Not a product feature | A manual, founder-run trial. Marked "proposed, founder to confirm". Business-model.md section 3: not deliverable as a self-serve product today |
| "Not selling anything yet" | True | No billing exists |

Claims the emails must NOT make, and do not make:
- SOC 2, ISO 27001, SAML, SSO, private or on-premise deployment. None is verified (STATE.md, icp.md disqualifiers).
- Support for Go, Rust, .NET, C# or any language outside JS, TS, TSX, Python and Java.
- That a mentor accepts a first pull request in the product. The mission, evidence and acceptance flow is not built (strategy sections 5 and 6, STATE.md "Next up").
- Any time-saved, ramp-time or mentor-hours figure. None has been measured (pilot-protocol.md section 9).
- That code is never stored or never leaves the company. File content is stored in the database, and excerpts go to the configured AI provider (business-model.md section 5).
- Prices. If asked, any figure must be labelled illustrative (strategy section 7).
- Customers, logos, testimonials or pilots. There are none.
- That the product measures competence or ranks people.

## Open items for the founder

- Decide whether to send Drafts 1 and 2 at all, or to start from your network instead (icp.md "How to finish the list", step 5).
- Decide whether outreach drafts may use a lower evidence bar for the company list (STATE.md "Needs founder" 11). Until you say so, these stay flagged.
- Merge the open fixes and set the required values before any real repository is connected (pilot-protocol.md section 3).
