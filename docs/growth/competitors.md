Status: draft for founder review

# Competitors and substitutes

Dated 2026-12-01. Track B of docs/ops/MANDATE.md. Read with docs/plans/2026-11-19-layer-2-strategy.md section 3 and docs/growth/research/problem-evidence.md.

## How to read this file

- Every claim below has a URL that I fetched on 2026-12-01. Vendor pages state what the vendor says. They are not independent facts.
- "Not stated on the page" means the fetched page did not mention it. It does not mean the product lacks it.
- Brainwhite claims are limited to what the strategy doc section 2 says exists in code ("present" means code exists, not that a production journey passed). I did not re-inspect src/ for this file. The mentor acceptance against a rubric is a Layer 2 plan item (strategy sections 5 and 6, P0), so treat it as not yet shipped until docs/ops/STATE.md says otherwise.
- I did not sign up for, or test, any product.

## Brainwhite, as the comparison baseline

Source: docs/plans/2026-11-19-layer-2-strategy.md sections 1, 2 and 5 (internal).
- Code analysis into a graph (AST parsing for JS, TS, TSX, Python, Java per the parser map), retrieval with graph context, GitHub App integration, learning paths, assignments, tasks, PR tracking, mentor feedback, reports.
- Intended differentiator: an engineer delivers a real change on one service and a mentor accepts it against a rubric, with evidence. This is the plan, not the current state.
- Known gap in the product's own claims: the strategy doc lists public copy claims that code does not support (source never stored, SOC 2, SAML, other languages). Do not repeat them in outreach.

## Summary table

| Product | What it is, per its own page | Overlaps with Brainwhite on | Does not state (on the fetched page) |
|---|---|---|---|
| Swimm | Now sells agentic modernization of legacy systems as a service | Verified code map, tied to code | Onboarding of a new hire, learning paths, mentor acceptance |
| Sourcegraph Cody | AI coding assistant using Sourcegraph search context | Questions about a codebase | Onboarding path, tasks, readiness evidence |
| Sourcegraph Amp | Coding agent with cloud sandboxes | None direct | Any onboarding or learning feature |
| GitHub Copilot | AI coding agent inside GitHub | Explore a codebase, issue to PR flow, same place as the buyer's repo | Learning path, mentor acceptance of a first PR |
| Glean | Enterprise AI search, assistant, agents over company data | Company knowledge Q&A, GitHub connector | Code graph, engineer-specific onboarding |
| Unblocked | Context layer over code, conversations, issues, docs for agents | Code plus team context Q&A with source links | Learning path, readiness evidence |
| Cursor | AI coding agent in editor, terminal, Slack, GitHub PR review | Asking about code as the learner works | Onboarding or readiness features |
| Backstage | Open source developer portal with catalog and TechDocs | Service catalog and docs-as-code | AI answers, learning path, readiness evidence |
| Docsy | Hugo theme for documentation sites | Documentation as a substitute | Everything beyond a docs site |

## Per-product notes

### Swimm
- Source: https://swimm.io/ (fetched 2026-12-01).
- The homepage headline is "Agentic modernization, delivered". It describes three services: Application Delivery, System Intelligence and AI Operability, all on "one verified map of your system".
- Stated coverage: "100% coverage on supported stacks", "95%+ accurate", mainframe and legacy languages (COBOL, JCL, PL/I) plus Java and .NET. Stated security: "SOC 2 and ISO 27001", on-premise including air-gapped, customer-managed LLMs. These are Swimm's claims and I did not verify them.
- Engagement starts with a one-week grounding sample on the customer's code and a scoping call. This is a services model.
- Change from the strategy doc: section 3 of the strategy cites Swimm onboarding playlists from a historical blog post. The current homepage does not mention onboarding at all. Swimm appears to have moved to legacy modernization. I did not fetch Swimm's blog or docs, so I cannot say whether the onboarding product still exists. Unverified.
- Gap for Brainwhite: Swimm's current buyer is a large legacy estate. A 20-150 engineer GitHub-first company is not who the homepage addresses.
- Threat: the verified-map claim and air-gapped/SOC 2 posture are stronger than Brainwhite's today. If Swimm still sells onboarding playlists, check it before outreach.

### Sourcegraph Cody
- Sources: https://sourcegraph.com/cody (docs page, fetched 2026-12-01); https://sourcegraph.com/pricing (fetched, but the text returned had feature names only and no prices).
- Cody page: "AI coding assistant ... to help you understand, write, and fix code faster", chat with context from the Sourcegraph Search API, available in VS Code, JetBrains, Visual Studio and web. The availability note says "Supported on Sourcegraph Enterprise".
- The pricing page text lists Deep Search, code search, batch changes, MCP server, self-hosted and "Credits included per user". I could not read prices or tier names from it. Unverified.
- Gap: Q&A and context, with no learning path, task assignment or readiness evidence stated.
- Note: the page says Cody is supported on Enterprise. Whether a team under 150 engineers can buy it is not shown on what I fetched.

### Sourcegraph Amp
- Source: https://ampcode.com/ (fetched 2026-12-01).
- Positioned as "The Agent for Companies of the Future": cloud "orbs", spaces, automations, multiplayer threads. The page states a 21-person team ships with no mandatory pull requests and that "code review will die".
- Customer list on the page includes Intel, Westpac, Indeed and others. The page does not say how each uses it.
- I did not confirm Amp is a Sourcegraph product from this page (the page does not say so). Unverified relationship. Treat Amp as a separate agent vendor.
- Gap: no onboarding, learning or readiness content on the page. The vendor's stance (review is going away) is the opposite of Brainwhite's human-acceptance premise. That is a market signal to watch, not evidence about customers.

### GitHub Copilot
- Source: https://github.com/features/copilot (fetched 2026-12-01).
- Describes itself as an AI coding agent that helps with "exploring your codebase, planning your project, automating your workflows, reviewing your changes". Changes can "start as an issue, be picked up by an agent, return as a pull request, get reviewed ... and be merged" in GitHub.
- Plans on the page: Free $0, Pro $10, Pro+ $39, Max $100 per user per month, plus Business and Enterprise plans (their prices were not on the text I fetched). Usage is metered in "GitHub AI Credits".
- This is the most direct threat for a GitHub-first buyer: it lives in the same place as the repo, the issue, the PR and the review, and the buyer likely already pays for it.
- Gap on the page: no learning path, no readiness rubric, no mentor acceptance step. Copilot code review is aimed at quality and security, not at checking the learner understands the change.
- I did not test whether Copilot chat answers architecture questions well on a given repo.

### Glean
- Sources: https://www.glean.com/product/overview and https://www.glean.com/pricing (fetched 2026-12-01).
- "The enterprise AI platform that puts company context to work": enterprise search, assistant, agents, connectors, an "Enterprise Graph". The pricing page lists GitHub among connected sources and names customers such as Zapier, Webflow and Intuit.
- No price is shown. Demo request only.
- Gap: general company knowledge, not an engineer's path to a first accepted change. Likely sized for much larger companies than the 20-150 engineer target (inference from the customer logos and demo-only sales, not stated).

### Unblocked
- Source: https://getunblocked.com/ (fetched 2026-12-01). Strategy doc also cites https://getunblocked.com/pricing/ ($29 per user per month billed annually, $35 monthly, 21-day trial). I did not re-fetch the pricing page, so those prices are carried over from the strategy doc and unverified today. The homepage confirms a "free 21-day trial".
- Pitch: "context layer for agentic software development" across code, conversations, issues, docs and production systems, with conflict resolution and source links. Claims 62% lower cost and 76% fewer tokens on 107 tasks versus separate MCP connectors. This is a vendor benchmark about agent cost, not about onboarding.
- Lists SOC 2 Type II, SSO and SCIM.
- Gap: serves agents and developers with context. Not stated: learning path, tasks, readiness evidence. Its older positioning was developer Q&A, so a pivot toward onboarding is possible.

### Cursor and generic AI assistants
- Source: https://cursor.com/features (fetched 2026-12-01). I tried https://cursor.com/pricing and it redirected to a different domain, which I did not follow, so I have no Cursor pricing.
- Page text: autonomous agents, "reviews PRs in GitHub", usable in terminal and Slack, "Trusted by over half of the Fortune 500" (vendor claim). No mention of onboarding.
- Generic assistants (Cursor, Copilot, Claude, ChatGPT) are the real default alternative: a new hire opens the repo and asks questions. Evidence on their effect is in problem-evidence.md: DX reports 49 days to 10th PR with daily AI use versus 91 without, in one six-enterprise cut (https://getdx.com/blog/ai-cuts-developer-onboarding-time-in-half/, cited from that file, not re-fetched today).
- Gap: nothing in them tells a manager when the engineer is ready, and nothing ties the learning to one service and a mentor decision. This is the one gap I see across all rows, and it is a hypothesis (problem-evidence.md "What survives").

### Backstage and internal docs
- Source: https://backstage.io/docs/overview/what-is-backstage (fetched 2026-12-01).
- "Open source framework for building developer portals", with a software catalog, software templates and TechDocs ("docs like code"). CNCF Incubation project.
- Spotify's time-to-10th-PR figures (60+ days, and a claimed 55% onboarding decrease after Backstage) are in problem-evidence.md F4. The 55% figure is a vendor claim from the makers and I did not re-fetch it.
- Gap: a catalogue and docs are static. Someone must write and maintain them, and the portal needs platform engineers to run. Not stated on the page: AI answers from code, learning paths, readiness. For a 20-150 engineer team the cost of running Backstage is a judgment, not a fact I sourced.
- Internal docs (Notion, Confluence, README) are the most common substitute. I have no fetched source on their effectiveness. Stack Overflow 2024 reports 70% of respondents know where to find answers (problem-evidence.md F3), which weakens the "docs are missing" story.

### Docsy and "Onboard-type" tools
- Source: https://www.docsy.dev/ (fetched 2026-12-01). Docsy is "a theme for the Hugo static site generator" for technical documentation. It is a docs-site tool, not an onboarding product. It belongs under "internal docs" above.
- "Onboard-type tools" is not a named product, and I could not identify which one you meant. Unverified. Candidates I did not fetch: HR onboarding suites (not code-aware), and developer onboarding tools such as Swimm. Tell me the names and I will add dated entries.

## Where the gap is

The gap is narrow. None of the fetched pages says the product checks that a learner understands a change and records a mentor's decision against a rubric. Every vendor above is moving toward agents that write code, or toward context for agents. That leaves "a human verifies understanding on a real change" unclaimed in the pages I read. Absence on a marketing page is weak evidence. I did not search every vendor's docs or changelog.

## Where the thesis is weak

1. Copilot is already in the buyer's GitHub. It explores codebases and runs the issue to PR flow. A buyer can say "we already have that" about any code Q&A feature. Brainwhite has to win on the learning path and acceptance step, not on answers.
2. The gap is unproven demand. problem-evidence.md found no study that managers lack evidence of readiness, and no public measure of senior time per hire. A gap nobody pays to close is not a market.
3. Vendors are moving the other way. Amp's page says review will die. If teams stop reviewing PRs, a mentor-accepted first PR matters less to them. The 20-150 engineer segment may split between teams that want more review control and teams adopting agent-first workflows.
4. The strongest competitor evidence is about agents and context. Unblocked and Glean are funded to expand into adjacent jobs, and a learning path feature is a small addition for either. Swimm's pivot away from onboarding (if confirmed) suggests the standalone onboarding market was hard, but I have no source for why it moved.
5. Brainwhite's own trust gaps (security copy, storage claims, no SOC 2, no SAML per STATE.md) are real obstacles next to vendors who state SOC 2 and SSO on their pages.
6. Backstage and docs are free or cheap and already installed at some target companies. The price comparison has to be against doing nothing and against a mentor's time, and no source quantifies the latter.

## Open items

- Confirm whether Swimm still sells onboarding (fetch swimm.io/blog, docs).
- Fetch Copilot Business and Enterprise pricing from docs.github.com. Fetch Cursor pricing from a canonical URL.
- Re-fetch the Unblocked and Greptile pricing pages before quoting prices.
- Founder to name the "Onboard-type" tools to compare.
- Test, in an interview, what the last new hire actually used besides a generic assistant.
