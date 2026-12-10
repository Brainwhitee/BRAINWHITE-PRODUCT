Status: draft for founder review

# Ideal customer profile and target list

Dated 2026-12-01. Sources: docs/plans/2026-11-19-layer-2-strategy.md sections 4 and 6, docs/growth/research/problem-evidence.md. Public role titles only. No personal data.

## Result in one line

0 of 30 target companies are verified. I could not confirm "GitHub-first" and "20-150 engineers" for any company from public careers pages, so I list none as qualified. 30 remain.

## ICP (from the strategy; these are assumptions to test, not market facts)

- Company: software company, roughly 20-150 engineers (strategy section 4 says these limits are targeting assumptions).
- Code host: GitHub is where code, issues and PRs live.
- Stack: at least one service in JS/TS, Python or Java (the parser map per strategy section 2). The strategy's first scope is a supported JS/TS service.
- Buyer: engineering manager, Head of Engineering or CTO. Champion: the tech lead who repeats the same architecture walkthrough. Daily user: a new hire, internal transferee or contractor.
- Quantitative evidence for the problem comes from companies with 500+ developers (problem-evidence.md). It has not been tested at this size.

## Triggers (public signals that onboarding is about to happen)

1. An open engineering role on a public job board for a service in the supported stack, posted recently.
2. Several engineering roles open at once (a hiring wave means several joiners).
3. A public statement that a team is being created, split or reorganised. Internal transfers are not visible from outside, so ask in interviews.
4. A funding announcement followed by engineering hiring. The announcement alone is not a trigger.

A job posting shows hiring intent, not that a mentor is overloaded. Treat it as a reason to contact, not proof of pain.

## Disqualifiers

- No GitHub use (GitLab, Bitbucket, self-hosted only), or an air-gapped requirement.
- Estate is mainly languages the parser map does not cover.
- Needs SOC 2 report, SAML or private deployment before a pilot. STATE.md and strategy section 2 say these are not verified as available.
- Fewer than about 20 engineers (little repeated onboarding) or well over 150 (procurement and identity needs).
- Wants automated employee ranking (strategy section 4 excludes this).
- No new joiner expected in the next 60 days and no willing mentor.
- Already standardised on a platform team and portal such as Backstage with its own onboarding programme (a judgment; ask in interviews).

## Verification rule used

A company is listed as verified only if I fetched a public page that shows all three: (a) GitHub-first (public GitHub org or careers page naming GitHub), (b) 20-150 engineers, from a source that states the engineering headcount or a total headcount that makes the range certain, (c) a current engineering role with its URL.

Careers pages and job-board feeds I fetched list roles and perks. They do not state engineer headcount, and most do not say how code is hosted. So (b) failed for every company I checked, and I did not guess.

## Companies checked on 2026-12-01 and why none qualified

| Company | Page fetched | What the page showed | Why not listed |
|---|---|---|---|
| PostHog | https://posthog.com/careers | Page says "a company of 240+ people" and "looking to add 11 team members" | Total headcount is above 150 and engineer share is not stated. Likely above the range, unconfirmed. Excluded. |
| Linear | https://api.ashbyhq.com/posting-api/job-board/linear | Job feed returned. First role is Senior / Staff Fullstack Engineer (TypeScript, React, GraphQL, PostgreSQL), published 2021-04-27 and still listed. Says "small team". Says it serves 50,000+ companies | No engineer headcount, no stated code host. The oldest listing is an evergreen role, so it is a weak hiring signal. Not verified. |
| Railway | https://railway.com/careers | "small, fully remote team", 2,000,000+ users | No headcount, no code host, roles not visible in the text I got. Not verified. |
| Dub | https://dub.co/careers | Benefits text only | No headcount, no roles in the text I got. Not verified. |
| Cal.com | https://cal.com/jobs | Page text had only a heading | No usable content. Not verified. |
| Vercel | https://boards-api.greenhouse.io/v1/boards/vercel/jobs | Job feed shows many roles including sales | Likely far above 150 engineers (not sourced). Excluded as an inference, not a verified fact. |

None of these is a recommendation to contact. The founder can reuse the rows to avoid repeating the checks.

## Why I stopped

Public job pages do not carry the engineer headcount, and a company's LinkedIn or Crunchbase headcount bands are not fetchable with my tools and are self-reported. Guessing from reputation would put unverified names on a list the founder may use for outreach. A faster honest route is below.

## How to finish the list (proposal for the founder)

1. Pick a source with stated headcount that I can fetch: company team pages that list engineers by name (count only, no names recorded), or public engineering handbooks. Companies that publish a team page are a better pool than ones that do not.
2. Use job-board feeds to confirm a current engineering role. Public JSON feeds exist for Ashby (api.ashbyhq.com/posting-api/job-board/<company>) and Greenhouse (boards-api.greenhouse.io/v1/boards/<company>/jobs); both worked today.
3. Confirm GitHub use from a public GitHub org with active repos, or from a job description naming GitHub.
4. Record each company in the table below only when all three checks pass, with all three URLs.
5. Alternatively, start from the founder's network and ask the headcount question directly in the first conversation. Strategy section 4 already plans to recruit through the founder's network.

## Verified target list

Format for each verified entry: company, engineering headcount with URL, GitHub evidence with URL, open engineering role (public title only) with URL, why-now.

| # | Company | Engineers (source) | GitHub-first (source) | Open role, public title (source) | Why now |
|---|---|---|---|---|---|
| - | none verified | - | - | - | - |

Verified: 0. Remaining to find: 30.

## Open items

- Founder decision: accept a smaller verified list, or allow a lower evidence bar (flagged as "headcount unverified") for exploratory outreach drafts.
- Founder to supply any warm introductions. Those need no headcount proof to start a conversation.
