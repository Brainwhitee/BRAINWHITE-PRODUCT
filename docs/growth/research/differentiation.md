Status: draft for founder review

# Differentiation and word of mouth: what could make Brainwhite clearly better

Retrieved: 2026-12-02 (inferred from STATE.md and the newest timestamps in fetched data; correct it if wrong). Track B of docs/ops/MANDATE.md. No code was read or changed. Code facts below come from docs/plans/2026-11-19-layer-2-strategy.md, docs/plans/2026-12-02-v2-product-spec.md, docs/growth/ux-audit.md, docs/ops/STATE.md and package.json. I did not open src/.

Read with docs/growth/competitors.md (2026-12-01) and docs/growth/research/problem-evidence.md. This file updates the competitor facts that changed and does not repeat the rest.

## How to read this file

- Every external claim has a link and a date. "Undated page" means the fetched page showed no date; the retrieval date is 2026-12-02.
- Strength labels: primary = the company's own page or a standards body, about itself; secondary = someone else describing it; weak = aggregator, newsletter or vendor-written comparison. A company describing its own growth is primary evidence of what it says, not of why it grew.
- Scores in section 3 are my judgement. They are not data.
- Reddit blocked the fetch tool (HTTP 403), so no Reddit quote is used.
- Content was rephrased for compliance with licensing restrictions, except for the short quotes in quotation marks.

## Summary

1. Developer tools that spread by word of mouth share three traits in the sources I found: one person gets value alone within minutes, the product produces a link or output that other people open in their normal workflow, and the company publishes its shipping cadence. The evidence is mostly company self-description. For none of them did I find independent proof of cause.
2. Brainwhite differs from those tools in one way that matters: it is used around hiring events, not daily. That gives it fewer chances to be recommended. The design answer is to make artifacts that outlive one onboarding (a reviewed service tour, saved mentor answers) and to put a link in front of non-users at the moment a mentor reviews a first PR.
3. The competitor field moved since 2026-12-01. Sourcegraph announced Cody end of life for 2027-01-31. Swimm says it is becoming a services company. CodeSee was acquired by GitKraken in 2024. DeepWiki gives free generated wikis for public repos. The part still unclaimed in the pages I read is a human verifying understanding on a real change. That is weak evidence (marketing pages only).
4. Recommended order: reviewed service tour, explain-back with a mentor review brief, then the ask-once knowledge loop. The other four features wait for pilot evidence.
5. The first two depend on work that does not exist yet (mission model, evidence submission, mentor queue). Until those ship, none of this is real, and the doc says so per feature.

---

## 1. What makes developer tools spread

### Mechanism table

| Mechanism | Evidence | Strength | What it means for Brainwhite |
|---|---|---|---|
| Single-player value before team buy-in | Supabase says an early user posted the site on Hacker News while the company had about 80 alpha users, it stayed on the front page for days, and hosted databases grew about tenfold overnight. Same post claims 47% month-on-month database growth for 18 months. [Supabase, "How we launch at Supabase", 2021-11-26](https://supabase.com/blog/supabase-how-we-launch) | primary, self-reported | A tech lead must be able to get value for one service with no team purchase. Today the first value (a path) needs an Owner, GitHub App install, import and a published path. |
| Self-serve purchase and a product-grade website | PostHog says it has had over 500,000 team sign-ups, treats its website as a product, and sells self-serve. [PostHog handbook, "How we get users", undated page](https://posthog.com/handbook/how-we-get-users). It also states 70% of customers find it by word of mouth. [PostHog handbook, "Enduringly low prices", undated page](https://posthog.com/handbook/low-prices) | primary, self-reported | Our buyer is an engineering manager, so self-serve is plausible, but the pilot offer in the strategy is guided. Revisit after pilots. |
| Do not drift from users to buyers | The same PostHog page says founders it spoke to regretted letting their user-recommendation engine go once they focused on sales. [PostHog handbook, undated page](https://posthog.com/handbook/how-we-get-users) | primary, anecdote | The mentor and the learner are not the buyer. Keep mentors free (strategy section 7 already does) and design for the mentor's experience. |
| Link to a live artifact inside the existing workflow | Vercel gives every deployment a URL and shows the links in the Git provider's pull request comments. [Vercel docs, "Environments", undated page](https://vercel.com/docs/deployments/environments). External collaborators do not have to join the Vercel team to view a shared preview, and need an account only for protected previews or comments. [Vercel docs, "Sharing a Preview Deployment", undated page](https://vercel.com/docs/deployments/sharing-deployments) | primary (mechanism); no primary source on how much this drove growth. A secondary summary credits shared preview links ([Gupta, 2026-10](https://guptadeepak.com/gtm-map/companies/vercel/)) | A comment on the learner's PR linking to the mentor review brief exposes the product to every reviewer. Our version needs login (private code), which cuts the effect. |
| Free output on public repos with a README hook | DeepWiki is free for public GitHub repos. [Devin docs, "DeepWiki", undated page](https://docs.devin.ai/work-with-devin/deepwiki). The repo README offers a badge and says DeepWikis refresh automatically when the repo carries one. [CognitionAI/deepwiki, undated page](https://github.com/CognitionAI/deepwiki). Projects ask to add it, for example [nuxt/nuxt PR 33508, 2026-01-21](https://github.com/nuxt/nuxt/pull/33508) | primary (mechanism) | The hook works for public code. Our users are private repos, so we cannot copy it. DeepWiki also makes "a wiki for any repo" a free commodity. |
| Public shipping cadence | Linear's own method pages describe "build in public" and "launch and keep launching". [Linear Method: build in public, undated](https://linear.app/method/build-in-public), [Linear Method: launching, undated](https://linear.app/method/launching). Supabase ran Launch Weeks of daily feature announcements ([same Supabase post, 2021-11-26](https://supabase.com/blog/supabase-how-we-launch)) | primary (what they do) | A public changelog costs little and fits the "show the product is improving" need. It does not by itself create recommendations. |
| Extension store and community | Raycast shows private extensions to an organisation's members in its store. [Raycast manual, undated](https://manual.raycast.com/extensions). It runs an ambassador program for meetups. [Raycast, undated](https://www.raycast.com/ambassadors). A Raycast blog snippet lists a 30% commission on payments from users you bring to Pro. [Raycast blog, 2024-07-03](https://www.raycast.com/blog) | primary (mechanism) | Not a near-term fit. A mission template exchange is possible later. |
| Published internal handbook for credibility | PostHog published its internal processes so early users would trust that a real company stood behind it. [PostHog newsletter, undated page](https://posthog.com/newsletter/startup-marketing-for-noobs) | primary | Our trust gap is storage and security claims (strategy section 2). A plain "what is read, stored, sent" page matters more than a handbook. |

### Where the evidence is weak

- Linear: aggregator posts say about 40,000 paying companies, over $100M ARR and 0.5% of revenue spent on marketing ([Leadwave, 2026-11-11](https://getleadwave.io/dossier/how-linear-grew)), and "$35,000 on ads" ([Substack, 2026-04](https://dariadovzhikova.substack.com/p/linear-spent-35000-on-ads-ever)). I did not find a primary source for these figures. Do not repeat them.
- Cursor: every growth source I found is a newsletter or aggregator (for example [Origin Notes, 2026-08](https://originnotes.substack.com/p/cursor-gtm-playbook)). No primary source on mechanism. Not used above.
- Graphite: I found only secondary and vendor case-study material. I cannot say how it spread. Its stacked pull request workflow lives in the GitHub PR itself ([Graphite docs, undated](https://graphite.com/docs/best-practices-for-reviewing-stacks)), which is consistent with the "inside the existing workflow" pattern but is not evidence for it.
- Raycast usage statistics from [techlila, 2026-10](https://www.techlila.com/raycast-usage-statistics/) are a third-party site; not used.
- Survivorship: these are the tools that worked. I found no source comparing them to similar tools that did the same things and did not spread.

### Why Brainwhite is a harder case

All of the above are used daily by individuals. Brainwhite is used while someone is being onboarded, then goes quiet until the next hire or transfer. The strategy already notes that low activity between hiring events is not churn (section 8). The consequence for word of mouth is fewer natural moments to recommend. The artifacts in section 4 are meant to create moments between hires.

---

## 2. Competitors and adjacent tools, as of 2026-12-02

Only changes since docs/growth/competitors.md (2026-12-01) are new facts. Where I repeat a fact, the source is cited again.

| Product | Current status | Source | Weak spot for "first independent PR" |
|---|---|---|---|
| Sourcegraph Cody | End of life announced for 2027-01-31. Sourcegraph now describes search, Deep Search, MCP and agentic batch changes for engineers and agents. Cody Free and Pro were closed in mid-2025. | [Sourcegraph blog, 2026-11-09](https://sourcegraph.com/blog/sunsetting-cody-future-of-code-intelligence); [Sourcegraph changelog, 2025-06-25](https://sourcegraph.com/changelog/cody-plan-changes) | Retrieval infrastructure for engineers and agents. No learning path, task or readiness decision stated. $16,000 per year minimum is reported by a competitor ([Unblocked, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/)), outside the 20-150 engineer budget. |
| Swimm | Own blog says it is becoming a services company, selling modernization projects and not seats. A competitor roundup still lists Swimm for guided, code-linked walkthroughs priced by lines of code. The two disagree on emphasis. | [Swimm blog, search metadata dated 2026-05](https://swimm.io/blog/weve-stopped-asking-customers-to-bet-on-the-right-tool); [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/) | Legacy modernization buyer. A 20-150 engineer GitHub-first team is not who the blog addresses. This resolves the open item in competitors.md: Swimm no longer leads with onboarding. |
| CodeSee | Acquired by GitKraken on 2024-05-14, folded into GitKraken's developer experience platform. A third-party post says CodeSee shut down; I treat that as weak. I did not check whether CodeSee features still ship inside GitKraken. | [GitKraken press release, 2024-05-14](https://www.gitkraken.com/press/gitkraken-acquires-codesee); [IdeaProof, 2026-08](https://ideaproof.io/failure/codesee) | No standalone product to compete with today. A reminder that a code-visualization company raised money and was absorbed. |
| Unblocked | $29 per user per month billed annually, $35 monthly, 21-day trial (checked by Unblocked on 2026-09-21). Its own roundup says it covers tribal knowledge and "won't generate code walkthroughs". | [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/) | Answers questions. Per its own text it is one layer of three and does not do walkthroughs or acceptance. Vendor-written. |
| Greptile | A March 2026 post says $30 per developer per month including 50 reviews, then $1 per review. A later third-party review (2026-10) repeats $30 per developer. Other 2026 pages say $1 per credit with no seat fees, which is what the strategy doc cites. These conflict and I could not settle which is live. | [Greptile v4 post, 2026-03-05](https://www.greptile.com/blog/greptile-v4); [Cubic review, 2026-10](https://www.cubic.dev/blog/greptile-review); [Macroscope, 2026-11](https://macroscope.com/content/greptile-pricing-2026) | Reviews the pull request for problems. Does not test whether the author understands the change. Its review comments could be evidence for a mentor. |
| DeepWiki (Cognition) | Free generated wiki, diagrams and chat for public GitHub repos. Private repos need a Devin account. README badge keeps a wiki fresh. | [Devin docs, undated](https://docs.devin.ai/work-with-devin/deepwiki); [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/) | Generic and unreviewed. No mentor, task, or decision. Makes a plain "wiki for any repo" a poor thing to charge for. |
| GitHub Copilot, Cursor | Unchanged from competitors.md (2026-12-01). | [competitors.md](competitors.md) | Same as before: lives where the repo lives, no readiness decision stated. |
| Glean | Unchanged from competitors.md. | [competitors.md](competitors.md) | General company knowledge. |
| CodeScene | Analyses git history for code health, hotspots, knowledge distribution and a bus-factor "off-boarding" simulation. Reported prices are about 18 to 27 euros per active author per month (aggregator sites). | [CodeScene docs, undated](https://codescene.tdsynnex.com/docs/guides/simulations/offboarding-simulator.html); [CodeScene knowledge distribution docs, undated](https://codescene.tocaboca.com/docs/guides/social/knowledge-distribution.html); price from [ITQlick, 2026-06](https://www.itqlick.com/codescene/pricing), unverified | Measures who knows what, not whether a new engineer can take over. Means a knowledge-concentration map is not a unique feature. |
| GitHub Codespaces, Coder | Environment layer. Unblocked's roundup also says Gitpod became Ona and OpenAI announced acquiring Ona in June 2026 (vendor-written, not checked at the source). | [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/) | Gets a laptop to a running build. Does not teach the service. |
| Backstage | Apache-2.0 developer portal under CNCF, free but self-operated. | [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/) | Catalog and docs someone must write and keep current. |
| CodeContext (open source) | A solo author's Show HN post: tree-sitter parsing, dependency graph, PageRank "knowledge hotspots", a topologically sorted reading list, D3 view. MIT. The post claims time to first PR fell from 47 to 19 days across three teams; self-reported and unverifiable. 2 points. | [Show HN, 2025-12-14](https://news.ycombinator.com/item?id=46264211) | Shows that a "start here" reading list built from a graph is reproducible by one person in a weekend. Not a defensible feature on its own. |
| "Onboard-style LMS" | Not researched. HR onboarding and product-tour software is a different buyer; Unblocked's roundup notes search results for this category are dominated by product-tour tools. I did not identify a developer-specific LMS to compare. | [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/) | Founder to name the tools meant. |

Reading across the table: nobody's page, as fetched, says that a human reviewer decides readiness on a real change using evidence about the author's understanding. That is the same gap competitors.md found. It is weak evidence (marketing pages and one competitor's roundup). I did not read product docs or changelogs for most of these vendors.

Two threats to watch. Unblocked's roundup argues the problem is three layers (environment, codebase, tribal knowledge), which frames onboarding as a tool-stack purchase and not a mentor-accepted outcome. And Sourcegraph's post positions code understanding as infrastructure for coding agents as well as people, which, if buyers follow it, shrinks the share of the market that wants a human-learner product.

---

## 3. Real pain, in the words of engineers and managers

All are weak evidence: anonymous or self-selected, from threads that also contain disagreement. They show what people say, not how common it is. For measured data (DX, Microsoft, Stack Overflow) see problem-evidence.md.

| Quote or paraphrase | Source and date | What it points to | Caveat |
|---|---|---|---|
| "One of the hardest parts for onboarding is determining which code is relevant." The same commenter says that handing a new hire a 300K line codebase is failing them. | [HN user aantix, Ask HN thread, 2023-05-22](https://news.ycombinator.com/item?id=36029409) | The learner needs a short list of what matters in this service, and an order. Supports the service tour. | The commenter promotes a tracing product, Call Stacking, in the same comment. |
| A manager at a startup under 20 developers says machine setup alone takes about two and a half days, including homegrown tools nobody outside the company knows. | [HN user avinassh, same thread, 2023-05-22](https://news.ycombinator.com/item?id=36029409) | Environment friction is real but is a separate layer from understanding. Do not try to solve it. | One company. |
| "I've had to spend up to two weeks tracking people down to find out what access group I need." The same thread argues that writing yet another doc adds to the stale ones, with nothing to keep the new doc current. | [HN thread on onboarding documents, page undated (item id 45333182)](https://news.ycombinator.com/item?id=45333182) | Docs go stale. A tour that shows when it is stale is credible. Another generated document is not. | Access and setup pain, not code understanding. |
| A team adds two reviewers to every onboardee PR "to maximize knowledge sharing over speed" for the first month or two. | [HN user Tehnix, 2023-05-22](https://news.ycombinator.com/item?id=36029409) | Some teams already treat the first PRs as teaching moments. The mentor's review is the product moment. | A practice, not a complaint. |
| A contractor says projects often start with 300-500k lines of code, a list of missing behaviour, and the original developers gone. | [HN user anonzzzies, 2023-05-22](https://news.ycombinator.com/item?id=36029409) | The service-takeover case exists outside new hires. | One person. |
| A solo author argues most onboarding time goes to working out "which 15 files (out of 10,000) actually matter". | [Show HN, 2025-12-14](https://news.ycombinator.com/item?id=46264211) | Same relevance problem as the first row. | Marketing for his own tool; his 47 to 19 day figure is unverifiable. |
| A blog describes a typical first week as an account, a laptop, a wiki link and "take your time, look around the code". | [dev.to, about 2026-12-01](https://dev.to/explain-ink/how-to-bring-a-new-developer-into-a-codebase-in-the-first-week-akh) | The absence of a scoped first task. | A blog, probably written to sell something; I did not check the author. |
| Developer trust in AI answers is low while use is high: 84% use or plan to use AI tools and trust fell to 29%, as cited by Unblocked from Stack Overflow's February 2026 post. | [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/), citing [Stack Overflow, 2026-02-18](https://stackoverflow.blog/2026/02/18/closing-the-developer-ai-trust-gap/) | Citations and visible uncertainty are worth building. I did not open the Stack Overflow post. | Secondary. |

What I could not find: a manager saying, in their own words, that they cannot tell when a new engineer is ready. That is the same gap problem-evidence.md reported. The first interviews should ask for it directly.

---

## 4. Open-source building blocks

Charter rule: MIT, Apache-2.0, BSD or ISC may be added without asking, with justification in the PR body. Anything else needs the founder. Licences below were read from the GitHub API or the project's LICENSE file on 2026-12-02 unless marked.

Already in package.json: web-tree-sitter 0.25 and tree-sitter-wasms (MIT, [tree-sitter LICENSE](https://github.com/tree-sitter/tree-sitter/blob/master/LICENSE)). Not in package.json: any graph analysis or graph drawing library, any embedding library, any diagram library. STATE.md mentions a `mermaid-diagram.tsx` component with `securityLevel: "loose"` (an open medium finding); Mermaid is not in package.json, so I do not know how it is loaded. Confirm before reusing it.

| Need | Option | Licence | Fit and caveats |
|---|---|---|---|
| Code parsing | web-tree-sitter (in use) | MIT | Already used for JS, TS, TSX, Python, Java. Aider documents the pattern of tree-sitter symbol tags plus PageRank for a ranked repo map ([Aider docs, undated](https://aider.chat/docs/repomap.html)). Aider is Apache-2.0 ([GitHub API](https://api.github.com/repos/Aider-AI/aider)); use the idea, not the code. |
| Graph analysis (centrality, reach, communities) | graphology | MIT ([GitHub API](https://api.github.com/repos/graphology/graphology)) | Its metrics and algorithms ship as separate packages; I did not check their licences. Verify before adding. |
| Graph drawing, thousands of nodes | sigma.js (WebGL) | MIT ([GitHub API](https://api.github.com/repos/jacomyal/sigma.js)) | Describes itself as for thousands of nodes and edges. Pairs with graphology. |
| Graph drawing, richer layouts | Cytoscape.js | MIT ([GitHub API](https://api.github.com/repos/cytoscape/cytoscape.js), [project site](https://js.cytoscape.org/)) | Mature; includes analysis functions. |
| Graph drawing, custom node UI | React Flow (xyflow) | MIT ([GitHub API](https://api.github.com/repos/xyflow/xyflow/license)) | Good for hand-built flows and lesson paths; not designed for very large graphs (my judgement, not tested). |
| Diagrams from graph edges | Mermaid | MIT ([LICENSE](https://github.com/mermaid-js/mermaid/blob/develop/LICENSE)) | Fix `securityLevel` first. GitHub renders Mermaid in Markdown, which helps exports. |
| Diagrams (alternative) | D2 | MPL-2.0 ([LICENSE](https://github.com/d2lang/d2/blob/master/LICENSE.txt)) | Not on the allowed list. Needs a founder ruling or skip. |
| Social image rendering | Satori | MPL-2.0 ([LICENSE](https://github.com/vercel/satori/blob/main/LICENSE)) | Not on the allowed list. Not needed: private artifacts should not have social images. |
| JS/TS import graph cross-check | dependency-cruiser | MIT ([GitHub API](https://api.github.com/repos/sverweij/dependency-cruiser)) | JS and TS only; Python and Java stay on our parser. Optional validation of our edges. |
| Structural code search and convention checks | ast-grep | MIT ([GitHub API](https://api.github.com/repos/ast-grep/ast-grep)) | Rust CLI built on tree-sitter. Optional, for detecting repeated patterns ("how do handlers here validate input"). |
| Large-scale code search | Zoekt | Apache-2.0 ([LICENSE](https://github.com/sourcegraph/zoekt/blob/main/LICENSE)) | Operating a Go search service conflicts with serverless Vercel. Postgres narrowing already exists. Do not add. |
| Cross-repo symbol index format | SCIP | Apache-2.0 ([LICENSE](https://github.com/scip-code/scip/blob/main/LICENSE)) | Only useful with language indexers per language. Not now. |
| Local embeddings | Transformers.js | Apache-2.0 ([GitHub API](https://api.github.com/repos/huggingface/transformers.js)) | The library is Apache-2.0; each model has its own licence, which must be checked separately. Strategy section 2 says benchmark retrieval before adding vectors (ticket L2-11). |
| Vectors in Postgres | pgvector | PostgreSQL License, described as similar to BSD or MIT ([postgresql.org](https://www.postgresql.org/about/licence/), [Atlan, 2026-09](https://atlan.com/know/ai-agent/data-for-ai/what-is-pgvector/)) | Not on the charter's list by name. Founder ruling needed. Whether the production Postgres host offers it is unchecked. |
| Syntax highlighting in exports | Shiki | MIT ([GitHub API](https://api.github.com/repos/shikijs/shiki)) | For rendering cited snippets in a read-only page. |

Note: package.json already carries `three`, `@react-three/fiber`, `@paper-design/shaders-react` and `canvas-confetti`. None helps this product's outcome. Do not build a 3D codebase view.

---

## 5. Feature candidates, ranked

Scoring: word of mouth (WOM) and feasibility from 1 to 5, my judgement. Score = WOM x feasibility. Feasibility is "with existing code", so missing prerequisites lower it. Build size uses the strategy's labels: S = one focused session, M = two or three, L = more than three (split it). Ties are broken by fit with the first-independent-PR outcome.

| Rank | Feature | WOM | Feasibility | Score | Size |
|---|---|---|---|---|---|
| 1 | Reviewed service tour | 4 | 4 | 16 | M |
| 2 | Explain-back and mentor review brief | 5 | 3 | 15 | L |
| 3 | Ask-once knowledge loop | 4 | 3 | 12 | M |
| 4 | Starter-change finder | 3 | 3 | 9 | M |
| 5 | Precedent PRs | 4 | 2 | 8 | M to L |
| 6 | Change digest | 2 | 4 | 8 | S to M |
| 7 | Coverage map | 3 | 2 | 6 | L |

All seven are hypotheses. None is validated with a customer. Rows 1 and 2 depend on the mission model, evidence submission, rubric persistence and mentor queue (L2-13, L2-14, L2-17, L2-19 to L2-22), and on durable jobs (PRs #24 to #27) for anything that ingests data. STATE.md lists those as missing or unmerged.

### 5.1 Reviewed service tour

- **User moment.** A tech lead connects one service and within a short time has a cited tour: entry points, the files that matter in reading order, the main data flow, and where a typical change goes. The tech lead edits it, approves it, and sends the link to the next joiner instead of giving the walkthrough again. The joiner sees "reviewed by [name], analysed at commit [hash]".
- **Why competitors do not.** DeepWiki produces an unreviewed wiki, free for public repos only. Unblocked says it does not generate code walkthroughs. Swimm moved to services. Sourcegraph targets engineers and agents. None of the fetched pages describes a named human approving a commit-pinned tour of one service. Any of them could add it, so this is a head start and not a moat.
- **Existing code.** Graph and parsers, retrieval with citations (file and line), `createSuggestedPath` (a path drafted from the graph), incremental sync (source of staleness detection). Missing: approve/publish state and commit pin on a mission (L2-13, L2-14), analysed commit shown in citations (L2-17), the single-service scope (no service concept today).
- **OSS to use.** web-tree-sitter (in use). graphology for centrality to rank files (Aider's documented approach as prior art). Mermaid (after the `securityLevel` fix) for one data-flow diagram. Shiki for read-only snippets. CodeContext shows this ranking is easy to copy, so the value is in the review and the commit pin.
- **Size.** M on top of L2-13 and L2-14. No new infrastructure.
- **Measure.** Minutes from repository connected to tour approved. Share of tour sections the approver edits or deletes. Mentor walkthrough minutes per joiner (self-logged, against a baseline taken in the pilot protocol, small samples). Views by the joiner and by anyone else in the org. Share of tours reused for a second learner.
- **Evidence strength.** Medium for the pain (relevance problem, rows 1 and 6 in section 3), weak for the claim that a reviewed tour beats a generated wiki. Test it in the first pilot by also giving the learner the free DeepWiki-style output and asking which they used.

### 5.2 Explain-back and mentor review brief

- **User moment.** The learner opens the PR and writes why it works and how it is tested. The product also poses three or four questions built from their diff and the graph around it ("two callers outside this module use this function; what happens to them?"). The mentor receives one page: diff summary, callers affected, the learner's answers, where answers conflict with the code, and a rubric to accept or request changes with a reason. The mentor reviews understanding, not only the diff.
- **Why competitors do not.** Greptile, Copilot review and Graphite assess code. DX says time to 10th PR does not measure depth of understanding (problem-evidence.md F1). No fetched competitor page states a recorded mentor decision against a rubric. This is the strategy's differentiator, and the weakest-evidenced one: the demand for it is a hypothesis (problem-evidence.md, "What survives").
- **Existing code.** PR tracking through the GitHub webhook, `reviewTask` (manual approve or changes), `addFeedback`, retrieval with citations, graph neighbours. Missing: evidence submission (L2-19), rubric and decision records (L2-21), mentor queue and inbox (L2-22; nothing reads `Notification` today per the UX audit).
- **OSS to use.** web-tree-sitter to map changed lines to symbols, graphology to find callers. GitHub already returns the patch. No new package is required.
- **Size.** L overall (L2-19 to L2-22). The brief generator alone is M.
- **Measure.** Mentor minutes per review. Share of generated questions the mentor keeps, edits or discards (a quality signal; track it from the first pilot). Share of acceptances later reopened. Learner answer to "did writing this help you understand the change". Citation correctness on the fixed 50-question set (strategy threshold: 90%).
- **Risks.** Generated questions can be wrong, so the mentor sees them as drafts. The learner can feel tested. Show no score. Strategy section 12 says not to turn noisy signals into employment judgments. This feature must not become a ranking, and its UI must obey AGENTS.md section 10 (no pills, no provider names).
- **Dependency.** Sending diffs and explanations to a model needs a paid-tier AI key for customer code (V2 spec, decision 3).

### 5.3 Ask-once knowledge loop

- **User moment.** The learner asks something the chat cannot answer with a citation. One click sends the question, with the code context attached, to the mentor. The mentor answers once and chooses "keep for the next person". The answer is stored against the code it refers to and, for the next learner, appears first with the mentor's name and date. If that code changes, the answer is marked for review.
- **Why competitors do not.** Unblocked mines existing Slack, PR and ticket history. Guru has a verification workflow with re-verify dates, and Stack Internal stores Q&A (both per [Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/)). Overlap is real: the new part is tying the answer to graph nodes and staleness to code changes inside a learner flow.
- **Existing code.** Chat already replies honestly when evidence is missing (UX audit). `setBlocked`, `Notification` rows. Incremental sync can tell which nodes changed. Missing: an escalate button (L2-17), a mentor inbox (UX audit fix 3), and a saved-answer table.
- **OSS to use.** None required. If duplicate-question matching is wanted, Transformers.js or pgvector, only after the retrieval benchmark (L2-11) and a licence ruling for pgvector.
- **Size.** M, after the mentor inbox exists.
- **Measure.** Share of learner questions answered from a saved answer. Count of the same question reaching a mentor across successive learners (strategy section 8 names repeated unanswered questions). Mentor minutes per learner.
- **Evidence strength.** Weak to medium. The doc-staleness complaint is real (section 3), but I found no source showing mentors will curate answers consistently.

### 5.4 Starter-change finder

- **User moment.** The manager picks a service and sees a ranked list of open issues with reasons: small reach in the graph, adjacent tests, not a file only one person has ever touched, similar in size to past merged PRs. Choosing one takes minutes and replaces the manager guessing, which the UX audit lists as a gap ("only a pasted URL or an invented number").
- **Why competitors do not.** GitHub's "good first issue" label is applied by hand. CodeScene computes hotspots and knowledge distribution but its pages do not describe choosing a first task. No fetched page describes ranking tasks by blast radius for a new owner. Weak evidence.
- **Existing code.** Graph, tasks, GitHub App. Must fix first: `createIssueForTask` invents issue numbers (STATE.md Next up 4). Missing: reading open issues from GitHub, a fit score.
- **OSS to use.** graphology for reach. dependency-cruiser as an optional cross-check on JS and TS imports. Git history from the GitHub API.
- **Size.** M.
- **Measure.** Share of top-three suggestions the manager accepts. Share of picked tasks finished without the mentor swapping them. Compare time to first accepted PR with manual picks (directional, small n).
- **Risk.** A bad pick ruins the first impression. Ship it as suggestions the manager confirms, never automatic assignment.

### 5.5 Precedent PRs

- **User moment.** The task page shows "three merged PRs that changed this area, and what reviewers asked for". The learner learns local conventions before the first review. The mentor stops saying "look at how Sam did it".
- **Why competitors do not.** Unblocked cites PRs as sources when answering a question. I found no page describing task-scoped precedents surfaced before the question is asked. Overlap is likely: this is proactive and per task, and a chat product could add it.
- **Existing code.** GitHub App, PR tracking (only learner PRs today), file-to-graph mapping. Missing: ingesting merged PR history and review comments (new table, rate limits, org scoping, retention), which needs the jobs work (#24 to #27). Review comments contain names; store the minimum.
- **OSS to use.** None. Existing GitHub client code.
- **Size.** M to L.
- **Measure.** Mentor rating of the top three precedents on 20 sampled tasks (precision at 3). Learner opens and a one-question "did this help".
- **Evidence strength.** Weak. It is plausible from how mentors teach, but no source tests it.

### 5.6 Change digest

- **User moment.** After merges in the service, the owner gets a short note: new entry points, changed call paths, tour sections and saved answers that may now be wrong. The tour stays trustworthy, and a later transfer starts from a current tour.
- **Why competitors do not.** They partly do. Swimm keeps documentation synced to code ([Unblocked roundup, 2026-09-25](https://getunblocked.com/blog/best-developer-onboarding-tools/)). Not unique. Included because it keeps 5.1 and 5.3 honest, and because it gives the product a reason to show up between hires.
- **Existing code.** Incremental sync, sync plan, webhook. The webhook still syncs inline (STATE.md Next up 5).
- **OSS to use.** None.
- **Size.** S to M.
- **Measure.** Share of tour sections stale over 30 days. Digest open rate. Time from merge to stale flag.

### 5.7 Coverage map (system, not person)

- **User moment.** The mentor sees the service graph with regions the learner has read, asked about or changed, and regions that only one person has ever worked in. It suggests what to ask in the explain-back. It is a map of the system, with no score.
- **Why competitors do not.** Maps exist (Sourcegraph's code graph, Swimm's verified map, CodeScene knowledge distribution). None of the fetched pages ties a learner's activity to the map.
- **Existing code.** `/learn/map`, lesson completion, chat citations, PR changed files. Missing: recording which nodes were touched, and a visual that stays minimal under AGENTS.md section 10.
- **OSS to use.** sigma.js plus graphology, or Cytoscape.js, or React Flow. Pick the one that matches the current map code (not inspected).
- **Size.** L.
- **Measure.** Share of reviews where the mentor opens it. Whether it changes the questions the mentor asks. Learner survey on feeling monitored (show learners their own map).
- **Risk.** Reads as surveillance. This ranks last for that reason and because its word-of-mouth value is unclear.

### Recommended order

1. Cheap prerequisites from the UX audit: Copy Link, mentor kept on invitation, candidate dead end, mentor inbox, honest tasks. Without them nothing below can be shown to a pilot.
2. 5.1 tour with the mission model (L2-13, L2-14).
3. 5.2 explain-back and review brief with evidence, rubric and mentor queue (L2-19 to L2-22).
4. 5.3 ask-once, using the mentor inbox from step 1.
5. Wait for pilot evidence before 5.4 to 5.7.

---

## 6. The shareable moment and artifact loop

### The moments worth sharing

| Who | Moment | Artifact |
|---|---|---|
| Tech lead | "I did not repeat the architecture walkthrough." (strategy section 5) | The approved service tour, as a link |
| Mentor | "I reviewed the first PR in minutes and knew what they understood." | The review brief, linked from the PR |
| Manager | "The new engineer delivered a change, explained it, and I can show it." | The approved outcome summary (strategy section 8, step 4) |

### The loop

1. **Single-player entry.** A tech lead connects one service and gets a draft tour with no team purchase.
2. **Artifact one.** The approved tour goes to the joiner and, by expiring guest link, to a contractor or another team.
3. **Work happens.** The joiner learns, picks a starter change, opens a PR, and writes the explain-back.
4. **Artifact two.** The GitHub App comments on the PR with a link to the review brief. Other reviewers see it. They must log in because the code is private. That limits reach, and I have no data on how much.
5. **Decision.** The mentor accepts against the rubric.
6. **Artifact three.** The manager approves a private outcome summary: first accepted contribution, timeline, rubric result, mentor minutes. It is forwardable by an expiring, revocable link.
7. **Spread.** The recipient (a peer manager or CTO) sees how it was produced and can start step 1 for their own service. Add a plain "start a tour for your service" link. No badge styling, per AGENTS.md section 10.
8. **Reuse.** The tour and saved answers serve the next joiner or a transfer. This is the between-hires touchpoint.

The strategy's rule applies: the user sends the invitation themselves, with no contact upload and no automated outreach. Public case studies need separate consent and redaction.

### What to measure

- Forwards per accepted mission and the share of recipients who start a tour.
- Introductions volunteered by buyers (strategy threshold: 2 of 5; keep paid and rewarded referrals separate).
- Time from one accepted mission to the next mission started (the repeat-value measure).
- Where the loop breaks: recipients who open a link and cannot log in.

### Weak points in the loop

- Hiring is episodic, so the loop may run once or twice a year per customer.
- Private code means every artifact needs authentication, which blocks the Vercel-style open preview pattern.
- Pilot size is five. Any k-factor figure from five customers is noise. Report raw counts.
- Whether managers will forward a summary at all is untested. Ask in the first interviews.

---

## 7. What not to build

| Do not build | Reason |
|---|---|
| A generic "chat with any repo" or public wiki product | DeepWiki is free for public repos, Copilot and Cursor are already in the buyer's GitHub, and Sourcegraph is moving toward agents. No margin. |
| README badges or public pages for private repos | The DeepWiki hook relies on public code. For private repos it would leak existence of the repo. |
| Quizzes, points, streaks, leaderboards, a readiness score | Contradicts the strategy (no rankings), AGENTS.md section 10, and trust with mentors. The sources found do not support a score. |
| A cloud IDE or environment setup | Codespaces and Coder own it, and Ona was absorbed into agent products per a competitor's roundup. Link to the buyer's existing environment. |
| A general AI code reviewer | Greptile, Copilot and Graphite are funded for this. Use their review comments as evidence instead. |
| Slack, Notion or Confluence connectors now | Unblocked and Glean built their business on them. Add one only when a pilot shows missing information is the blocker. |
| Autonomous "AI writes the learner's PR" | Defeats the evidence of understanding that is the differentiator. |
| Vector search, a vector database or a new embedding stack before the retrieval benchmark | Strategy section 2 says benchmark first. Postgres narrowing plus graph ranking exists. |
| Zoekt, SCIP or a separate search service | Does not fit serverless, and Postgres narrowing already works at this scale (unmeasured above 150-engineer repos). |
| A new diagram language (D2) or social-image rendering (Satori) | MPL-2.0 is not on the allowed list, and private artifacts need no social previews. |
| 3D or animated code maps | three.js is already in dependencies, but it adds nothing to the first-PR outcome. |
| Seat-based or per-success pricing experiments now | Strategy section 7 already advises against pure pay-per-success. Keep manual pilot invoicing. |
| More languages before the first pilots | The parser map covers JS, TS, TSX, Python, Java. Expand on demand. |

---

## 8. Where this research is thin

- No customer has confirmed any feature here. Every score is my judgement.
- Word-of-mouth evidence is company self-description plus aggregator posts. Cursor, Linear and Graphite have no primary source in this file for how they spread.
- No source shows an onboarding tool spreading by word of mouth. Swimm and CodeSee did not, as far as I can tell; I did not find evidence for why.
- No manager quote about lacking readiness evidence. No Reddit data.
- Greptile pricing conflicts between sources. Swimm's current onboarding offer is uncertain beyond the May 2026 blog and a competitor's roundup. CodeSee's status inside GitKraken is unchecked.
- Licences were read from the GitHub API on the date above. Sub-packages (graphology metrics, model weights for Transformers.js) were not checked.

## 9. Decisions and checks for the founder

1. Rule on pgvector's PostgreSQL License and on MPL-2.0 (D2, Satori), or confirm both are out.
2. Confirm that a paid-tier AI key for customer code exists before any feature sends diffs, explanations or review comments to a model.
3. Whether to release the analyser (parser and graph) under an open-source licence. The repository is public, but I did not check whether it carries a licence. Supabase and PostHog describe open source as part of their spread, but I found no evidence it helps a manager-bought product. It is an IP decision only you can make.
4. Confirm how artifact sharing squares with the storage and retention statements still being reviewed (strategy section 2: pricing copy says source code is never stored permanently; the schema stores file content). Guest links must not go out before that is settled.
5. In the first five interviews, ask: what did the last hire use besides a generic assistant, would you forward an approved outcome summary to a peer, and how did you decide the person was ready.
6. Name the "Onboard-style" tools you want compared.
