Status: draft for founder review

# Brainwhite: investor memo

Dated 2026-12-01. Not sent. Numbers are labelled sourced, measured (counted from code) or assumption. URLs were fetched on 2026-12-01.

## Problem

When an engineer joins a team or takes over a service, a senior engineer repeats the architecture walkthrough, and the manager decides "ready" without a shared test.

Supported: DX's sample of 400 companies (500+ developers each) puts average time to a 10th merged PR at 33 days (sourced: https://getdx.com/blog/developer-ramp-up-time-continues-to-accelerate-with-ai/). In a Microsoft study, ten managers named independence as the final onboarding checkpoint, shown by examples such as driving complex features (sourced: https://arxiv.org/html/2103.05055).

Not supported: we found no public study of senior hours lost per hire, and no data from teams of 20 to 150 engineers. "Weeks of senior time" is an assumption.

## Solution: exists versus not built

In code today (no production customer journey verified):
- GitHub App connection and repository sync; parsing for JS, TS, TSX, Python and Java.
- Knowledge graph of modules, files, symbols and imports. Retrieval is Postgres search with BM25 ranking.
- Learner chat citing file and line ranges.
- Learning paths, tasks, GitHub pull request tracking with a heuristic PR score (a coaching signal).
- Mentor feedback records, weekly and final reports.

Not built: the mission, evidence and mentor acceptance flow (the intended differentiator), billing, SOC 2, SAML, other languages. Fixes for jobs, cron and security sit in open, unmerged pull requests. Task-to-issue linking has a known defect.

## Why now

DX says organisations now direct developers to ask AI about the codebase, shortening the "figuring things out" phase, and that time to 10th PR does not capture "the depth of understanding" of new hires. GitHub Copilot lists "exploring your codebase" among its functions (https://github.com/features/copilot). Hypothesis: as answers get cheap, verifying understanding on a real change is what stays scarce. Evidence is thin and needs interviews.

## Market size (bottom-up, US only)

| Step | Value | Label |
|---|---|---|
| US software developer, QA and tester jobs, 2025 | 1,905,400 | sourced: https://www.bls.gov/ooh/computer-and-information-technology/software-developers.htm |
| Share at companies with 20 to 150 engineers | 5% / 10% / 20% | assumption |
| Engineers per such company | 60 | assumption |
| Companies | 1,905,400 x share / 60 = 1,588 / 3,176 / 6,351 | arithmetic |
| GitHub-first with a supported stack | 40% | assumption |
| Target companies | 635 / 1,270 / 2,540 | arithmetic |
| Revenue per company per year | $299 x 12 = $3,588 | illustrative price |
| Revenue at 100% share | $2.3M / $4.6M / $9.1M | arithmetic |

BLS includes QA staff and non-tech employers and excludes other countries. Realistic share is far below 100%. On these inputs the segment alone is small. A larger case needs bigger customers, other regions or other use cases (transfers, contractors), none evidenced.

## Business model

Prices are illustrative experiments (strategy section 7). No billing exists.
- Free guided evaluation; $500 fixed pilot credited to a subscription; Core $299 per month; Growth $799 per month; mentors free.
- AI cost is estimated, because the app discards provider usage data: under $0.01 per repository index and about $0.12 per learner-week (range $0.03 to $0.52). Estimates from call counts and list prices.
- Margin depends on support time. At Core, 60% contribution margin holds only below about 1.6 direct support hours per customer per month (assumptions: $15 hosting, 3% + $0.30 fees, $60 per hour).

## Competition

- GitHub Copilot: inside the buyer's repo, issues and pull requests. Its page does not mention learning paths or mentor acceptance.
- Unblocked: context layer for agents across code, conversations and issues; lists SOC 2 Type II (https://getunblocked.com/). No onboarding path stated.
- Swimm: homepage now sells "agentic modernization" and lists SOC 2, ISO 27001, air-gapped deployment (https://swimm.io/). Whether it still sells onboarding is unchecked.
- Others: docs/growth/competitors.md. Vendor claims are not independent facts.

The gap is narrow and rests on absence from marketing pages. Competitors could add a learning path, and their security posture is ahead of ours.

## Traction

None. No users, customers, revenue, pilots, interviews or outreach sent.

## Risks

- Thesis untested: no evidence yet that managers lack readiness evidence or that mentor time is large.
- Generic AI assistants may remove the pain first.
- Retrieval trust is unbenchmarked.
- Security hardening in flight: pull requests unmerged, migrations and secrets pending.
- Code excerpts go to third-party AI providers; free-tier keys must not carry customer code.
- One founder; support time decides margin; hiring is episodic, so retention is unknown.

## What the next 90 days must prove

Thresholds from strategy section 9. They are decision thresholds on about five pilots, so results are directional.
1. Setup: at least 4 of 5 guided pilots reach a fresh indexed repository.
2. Activation: at least 80% of invited learners finish a first step within 2 working days.
3. Independent delivery: at least 4 of 5 pilots complete one mentor-accepted mission.
4. Mentor burden: about 25% median improvement over a recorded baseline.
5. Answer trust: at least 90% citation correctness on 50 fixed questions, zero access leaks.
6. Commercial: at least 3 of 5 pilots accept a written paid offer.
7. Repeat and referral (60 days): at least 3 of 5 customers reuse it; at least 2 of 5 volunteer an introduction.

Prerequisites: the founder merges the fixes, finds five qualified teams, and the acceptance flow is built or run on paper. If interviews contradict the thesis, change the problem.
