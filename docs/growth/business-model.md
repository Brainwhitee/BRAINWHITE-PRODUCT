Status: draft for founder review

# Business model: pricing unit, pilot offer, unit economics

Dated 2026-12-01. Mandate track C. Sources: docs/plans/2026-11-19-layer-2-strategy.md sections 7 and 9, docs/ops/STATE.md, the code paths listed in section 4, and the provider pages listed in section 5.

Every number carries one label:

- **measured**: counted from the code in this repository (a count of calls, a configured cap). Not a runtime measurement.
- **sourced**: taken from a public page, cited, fetched 2026-12-01.
- **assumption**: my input. Change it and recompute.

Nothing here is a result. There are no customers, no revenue, no billing and no recorded token usage. Section 8 lists what I could not measure.

## 1. Summary

- AI cost is small next to the price anchors. Per full repository index: at most 4 LLM calls (measured), about $0.003 to $0.005 (assumption on tokens, sourced prices). Per learner-week: about $0.03 to $0.52, mostly learner chat (assumption on chat turns).
- At the strategy's $299/month Core anchor, direct support time decides the margin, not AI cost. The 60% target holds only if direct support stays under about 1.5 hours per customer per month (formula and table in section 6).
- No billing exists. Seat prices ($47 annual-equivalent / $59 monthly per engineer) were removed from public pages in PR #23 because there is nothing to charge with. The prices in section 3 are experiments to put in front of buyers, not approved prices.
- The 60% contribution margin in the strategy is a target, not a result. The strategy's $30 model cost line was an illustration; the code-based estimate below is lower, but it has not been checked against real provider invoices.

## 2. Pricing unit options

Source for both: strategy section 7. Test with written offers (ticket L2-04); do not build two billing systems.

| | Seat (per engineer per month) | Maintained service plus active-mission allowance |
|---|---|---|
| What the buyer counts | Engineers with an account | Services kept current, learners actively on a mission |
| Anchor (displayed before PR #23) | $47 annual-equivalent, $59 monthly per engineer (from the strategy; removed from public pages) | $299 Core, $799 Growth (strategy, illustrative) |
| Matches how cost arises? | Poorly. Cost comes from learner activity and index runs, not from every engineer | Better. Learner-weeks drive chat and report cost; services drive index runs |
| Mentor and reviewer access | Ambiguous: counting mentors as seats penalises the people who make onboarding work | Free by design |
| Fit with episodic hiring | Revenue follows headcount, falls when hiring stops | Revenue follows maintained services, may survive a hiring pause (untested) |
| Buyer comprehension | Familiar | Unknown. This is the main thing to test |
| Billing build | Simple | Needs entitlements and a usage ledger (L2-29) |

Illustration of how the two diverge (assumption on team size): three learners at the $59 seat price is $177 per month, against $299 for Core with three active missions. A 100-seat purchase would be $5,900 per month, which no GitHub-first 20 to 150 engineer team is likely to buy for onboarding alone. I have no evidence either way, so this stays a probe question (interview guide section 8).

Definitions to keep stable in the offer (strategy section 7): a maintained service is a customer-confirmed scope in a repository with an owner, tracked source version and a published mission. An active mission is a learner's explicitly activated assignment. Previews, failed activations and mentor views are not billable. These objects do not exist in the product yet (STATE.md "Next up": the Layer 2 M2 flow is not built).

## 3. Tiers as experiments (not approved prices)

All figures are USD anchors from strategy section 7. None is approved. None is a forecast. No tax or local-currency view is included; for India, quote only after willingness to pay is tested, with no assumed conversion rate.

| Experiment | Illustrative offer | What it tests | Deliverable today? |
|---|---|---|---|
| Guided evaluation | One service, one learner, up to 30 days, no card | Can a qualified buyer reach an accepted contribution? | No. The mission, evidence and mentor acceptance flow is not built. Run only as a manual, founder-assisted trial and say so |
| Fixed paid pilot | $500, one scoped pilot, credited toward a subscription | Will a buyer pay for the outcome before rollout? | Same limit as above |
| Core | $299 per month, 3 maintained services, 3 simultaneously active missions, mentors free | Is the allowance understandable and valuable? | No billing or entitlements |
| Growth | $799 per month, 10 services, 10 active missions | Can larger teams reuse it without heavy support? | No |
| Extra capacity | Prepaid missions, price set after cost metering, no automatic overage | Does expansion follow useful work? | No |

Not recommended initially (strategy): pure pay-per-success pricing, because acceptance depends on task difficulty, access and reviewer availability.

## 4. AI cost: method and measured call counts

### 4.1 How the code calls models

All LLM traffic goes through `callAi` in `src/lib/ai.ts`. I searched `src/` for every `callAi(` call and for every `fetch(` to a provider. Result: seven call sites, no embedding calls anywhere (retrieval in `src/lib/domain/retrieve.ts` is Postgres ILIKE plus BM25 ranking in `rank.ts`, no vector model).

Provider order is by task (`getPriorityOrderForTask`): `summary` tries NVIDIA, Groq, Gemini; `report` tries NVIDIA, Gemini, Groq; `chat` and `public_chat` try Groq, NVIDIA, Gemini. Only providers with a key set are tried. Inside a provider, the code walks a list of model names until one returns text. Which provider is billed in production depends on which keys are set on Vercel, which I cannot see. `ai.ts` does not read the `usage` field of any response, so token counts are not recorded anywhere (see section 8).

| # | Call site | Task | Cap in code | Per-use LLM calls |
|---|---|---|---|---|
| 1 | `src/lib/analyser/pipeline.ts` lines 346-361: module summaries during a full sync | summary | `modules.slice(0, 3)`; `maxTokens: 140` | at most 3 per full index (measured) |
| 2 | `pipeline.ts` `summariseRollup` then `summarise.ts` `callLlm`: repository summary | summary | `stats.calls < budget` (`MAX_LLM_SUMMARIES`, default 15), stops after 2 failures; `maxTokens: 250`; uses at most 15 module summaries as input | at most 1 per full index (measured) |
| 3 | `src/lib/analyser/incremental.ts` (push-driven sync) | none | no `callAi` import; chunk summaries use `heuristicChunk` | 0 (measured) |
| 4 | `src/app/api/chat/route.ts`: learner chat turn | chat | `maxTokens: 750`; retrieval returns at most 5 snippets, each cut to 2,500 characters; question cut to 2,000 characters; selection cut to 1,500 characters; last 6 history messages | exactly 1 per turn when AI is configured and retrieval found snippets (measured). No per-user cap and no rate limit in the route (measured) |
| 5 | `src/lib/domain/reports.ts` `llmNarrative`: weekly and final report | report | `maxTokens: 900`; input is the full metrics JSON plus the template narrative | 1 per report (measured). Weekly report for each active assignment every 7 days; one final report on completion (`runJobs`) |
| 6 | `src/lib/domain/slides.ts` `generateSlides` | summary | `maxTokens: 3500` | 1 per deck, manager-initiated |
| 7 | `src/app/api/diagrams/route.ts` | summary | `maxTokens: 2000` | 1 per diagram, user-initiated |
| 8 | `src/app/api/support-chat/route.ts`: public website widget | public_chat | `maxTokens: 500`; message 1,500 characters; last 8 history messages of 1,000 characters | 1 per message; unauthenticated, not tied to a customer |

Findings that matter for cost:

1. **The per-file and per-chunk summaries are not LLM calls.** `buildChunks` output goes through `heuristicChunk` (string templates). Index cost does not grow with repository size. A 50-file repo and a 5,000-file repo make the same at most 4 calls (measured). Index cost that does grow with size is compute and database storage (`File.content` stores every indexed file), not measured here.
2. **Incremental syncs make zero LLM calls** (measured). A full sync happens on manual restart and whenever `planSync` falls back.
3. **Failover multiplies requests, not cost**, if failed requests are not billed. Each provider tries up to 4 to 5 model names in sequence. I assume only successful responses are billed (assumption, not verified with providers).
4. **Some model names in `ai.ts` have no public price or may not resolve.** STATE.md notes a dev log where Groq `llama-3.1-8b-instant` returned 404, and Groq's models page lists `llama-3.1-8b-instant` and `llama-3.3-70b-versatile` as "Enterprise / contact sales" with no public price. Those two are the code's defaults when `GROQ_MODEL` is unset. I did not test any model name.

### 4.2 Token assumptions (all assumption)

I could not run the app or call a provider from this session, so token counts are estimated from character caps in the code using 4 characters per token. Replace them with logged `usage` values when available (section 8).

| Call | Input tokens: low / base / high | Output tokens: low / base / high | Basis |
|---|---|---|---|
| Module summary (each) | 100 / 130 / 200 | 60 / 80 / 140 | Prompt is the module name, path and up to 8 file paths. High output equals `maxTokens: 140` |
| Repository rollup | 700 / 1,000 / 1,500 | 80 / 120 / 250 | Up to 15 heuristic module summaries of about 55 to 100 tokens each. High output equals `maxTokens: 250` |
| Learner chat turn | 2,000 / 3,000 / 6,700 | 200 / 300 / 750 | System prompt about 260 tokens; context up to 5 snippets of at most 2,500 characters (about 3,100 tokens at the cap, base assumes about 1,500 characters each); history up to 6 messages; selection up to about 400 tokens; question up to about 500 tokens. Base output matches the JUNIOR depth prompt (under about 180 words). High output equals `maxTokens: 750` |
| Weekly or final report | 1,800 / 2,500 / 5,000 | 350 / 500 / 900 | Metrics JSON (`computeMetrics`) plus the template narrative, which is roughly 400 to 600 tokens. High output equals `maxTokens: 900` |
| Slide deck | 700 / 800 / 900 | 1,500 / 2,500 / 3,500 | System prompt about 450 tokens. High output equals `maxTokens: 3500` |
| Diagram | 550 / 600 / 700 | 500 / 900 / 2,000 | System prompt about 400 tokens. High output equals `maxTokens: 2000` |
| Public support message | 1,200 / 2,000 / 3,500 | 100 / 200 / 500 | System prompt about 330 tokens plus history |

Reasoning or "thinking" tokens are billed as output on Gemini (the pricing page says "including thinking tokens"). If a configured model reasons, real output tokens can exceed the base values. The high column is the `maxTokens` ceiling and is the figure I treat as a bound only if the provider enforces `max_tokens` over reasoning tokens (not verified).

## 5. Provider list prices (sourced, fetched 2026-12-01)

| Provider and model | Input $/1M tokens | Output $/1M tokens | Source |
|---|---|---|---|
| Groq `qwen/qwen3.8-27b` | 0.80 | 4.00 | https://console.groq.com/docs/models |
| Groq `openai/gpt-oss-20b` | 0.17 | 0.36 | same page |
| Groq `openai/gpt-oss-120b` | 0.33 | 0.71 | same page |
| Groq `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` | not public ("Enterprise, contact sales") | not public | same page |
| Gemini `gemini-3.8-flash` | 0.75 through 2026-12-31, then 1.50 | 3.75 through 2026-12-31, then 7.50 | https://aistudio.google.com/docs/pricing (paid tier, standard) |
| Gemini `gemini-3.5-flash-lite` | 0.30 | 2.50 | same page |
| Gemini `gemini-2.5-flash` | 0.30 | 2.50 | same page. Marked deprecated; routes to `gemini-3.5-flash-lite` billing from 2026-12-01 |
| Gemini `gemini-2.5-pro` | 1.25 (prompts up to 200k) | 10.00 | same page. Marked deprecated; routes to `gemini-3.8-flash` billing from 2026-12-01 |
| NVIDIA NIM (`meta/llama-3.3-70b-instruct` and others) | not found | not found | https://build.nvidia.com/meta/llama-3_3-70b-instruct is a model card with no per-token price. I did not find a public production list price |
| Anthropic (fallback in `ai.ts`) | not fetched | not fetched | no model from this provider was priced |

Notes:

- `groq.com/pricing` returned marketing text with no table, so the Groq prices come from the console models page.
- `.env.example` configures `GROQ_MODEL=qwen/qwen3.8-27b`, `GROQ_FAST_MODEL=openai/gpt-oss-20b`, `GEMINI_MODEL=gemini-2.5-flash` and `GEMINI_REPORT_MODEL=gemini-2.5-pro`. The code defaults without env vars differ (`llama-3.3-70b-versatile`, `gemini-1.5-pro`, `gemini-1.5-flash`). I priced the `.env.example` choices, because those are the ones with public prices. Which values are set in production is unknown to me.
- Gemini free tier: the pricing page states free-tier content is "used to improve our products"; paid tier content is not. `.env.example` points to the free tier. Customer code must not go through a free-tier key. All prices used below are paid-tier prices. This is a data-handling decision for the founder (also relevant to the strategy's open privacy-claim review).
- Prices change. Re-fetch the two pages before quoting any number to a buyer.

Pricing scenarios used below:

- **Route G (chat and index on Groq qwen3.8-27b; reports on Gemini 3.8 Flash at the 2027 rate):** the conservative priced route.
- **Route L (everything on Gemini 3.5 Flash-Lite, $0.30 / $2.50):** a cheaper alternative the code can reach through the Gemini fallback.

## 6. Unit economics

### 6.1 Cost per full repository index

Formula: `c_index = Σ over calls (in_tokens × p_in + out_tokens × p_out) / 1,000,000`, with 3 module calls and 1 rollup call.

| Case | Input tokens | Output tokens | Route G (0.80 / 4.00) | Route L (0.30 / 2.50) |
|---|---|---|---|---|
| Low | 3 × 100 + 700 = 1,000 | 3 × 60 + 80 = 260 | $0.0018 | $0.0010 |
| Base | 3 × 130 + 1,000 = 1,390 | 3 × 80 + 120 = 360 | $0.0026 | $0.0013 |
| High | 3 × 200 + 1,500 = 2,100 | 3 × 140 + 250 = 670 | $0.0044 | $0.0023 |

Worked base case, Route G: 1,390 × 0.80 / 1e6 = $0.00111; 360 × 4.00 / 1e6 = $0.00144; total $0.0026. So the AI part of an index is under half a cent (assumption on tokens, measured on call count, sourced on price). It is the same for a small or a large repository. Compute, storage and the GitHub clone are not in this number.

### 6.2 Cost per learner-week

Formula: `c_week = T × c_turn + c_report`, where `T` is chat turns per learner-week.

- `c_turn` (Route G): low (2,000 in, 200 out) = $0.0024; base (3,000 / 300) = $0.0036; high (6,700 / 750) = $0.0084.
- `c_report` (Gemini 3.8 Flash at 2027 rate, $1.50 / $7.50): low (1,800 / 350) = $0.0053; base (2,500 / 500) = $0.0075; high (5,000 / 900) = $0.0143.
- `T` is an assumption. The code has no cap and I have no usage data: low 10, base 30, high 60.

| Case | T | Chat | Report | Per learner-week |
|---|---|---|---|---|
| Low | 10 | 10 × 0.0024 = $0.024 | $0.005 | about $0.03 |
| Base | 30 | 30 × 0.0036 = $0.108 | $0.008 | about $0.12 |
| High | 60 | 60 × 0.0084 = $0.504 | $0.014 | about $0.52 |

Per mission, assuming 4 active weeks plus one final report (assumption): low about $0.12, base about $0.47, high about $2.10.

The route matters, so here is the same arithmetic on Route L. Base chat turn (3,000 in, 300 out) = 3,000 × 0.30 / 1e6 + 300 × 2.50 / 1e6 = $0.00165. Base report (2,500 in, 500 out) = $0.0020. Base learner-week = 30 × 0.00165 + 0.0020 = about $0.05.

Manager-initiated extras (not part of the learner-week), Route G: slide deck base (800 in, 2,500 out) = $0.0106; diagram base (600 in, 900 out) = $0.0041; public support message base (2,000 in, 200 out on `gpt-oss-20b`) = $0.0004. The public chat has no customer to attribute cost to and, per STATE.md, no global cap; it is an abuse exposure, not a unit cost.

### 6.3 Contribution margin and payback (formulas)

```
Revenue R                       per customer per month
AI cost A       = I × c_index + L × c_week
                  I = full indexes per month, L = active learner-weeks per month
Hosting/storage F               per customer per month
Collection P    = p × R + f     payment processor fee
Support S       = h × r         h = direct support hours per month, r = cost per hour
Contribution    CM = R − A − F − P − S
Margin          CM% = CM / R
Payback (months) = CAC / CM     CAC = cost to acquire one customer
```

Inputs for the Core anchor (every input is an assumption unless stated):

| Input | Value | Label |
|---|---|---|
| R | $299 | strategy anchor, experiment, not approved |
| I | 4 full indexes per month | assumption |
| L | 13 learner-weeks per month (3 active missions × about 4.33 weeks) | assumption on the allowance in the strategy |
| c_index, c_week | base $0.0026 and $0.12; high $0.0044 and $0.52 | section 6.1 and 6.2 |
| A | base about $1.5; high about $6.8 | formula, from the rows above |
| F | $15 | assumption, taken from the strategy's illustrative figure; not measured |
| P | 3% × R + $0.30 = $9.27 | assumption: no billing provider chosen. Verify against the provider's published rate when one is selected |
| r | $60 per hour | assumption, a placeholder for founder time |
| h | 1, 2, 4, 8 hours per month | assumption, the variable that matters |
| CAC | $500, $1,500, $3,000 | assumption, no acquisition has happened |

Sensitivity: contribution margin per month (CM%) by direct support hours and AI cost case.

| h (hours/month) | S | Base AI (A = $1.5): CM, CM% | High AI (A = $6.8): CM, CM% |
|---|---|---|---|
| 1 | $60 | $213, 71% | $208, 70% |
| 2 | $120 | $153, 51% | $148, 49% |
| 4 | $240 | $33, 11% | $28, 9% |
| 8 | $480 | −$207, −69% | −$212, −71% |

Reading: a 60% margin needs CM ≥ $179.40, so `S ≤ R − A − F − P − 179.40`. Base case: 299 − 1.5 − 15 − 9.27 − 179.4 = $93.8, which is 1.6 support hours at $60. High AI case: $88.5, which is 1.5 hours. A change from base to high AI cost moves margin by about 1 point. A change in support hours from 1 to 4 moves it by about 60 points. The strategy's own illustration ($30 model cost, $45 support) reached 67%; the difference here is mainly the lower AI cost and a higher support input.

Payback in months, `CAC / CM`, base AI cost:

| CAC (assumption) | h = 1 (CM $213) | h = 2 (CM $153) | h = 4 (CM $33) |
|---|---|---|---|
| $500 | 2.3 | 3.3 | 15.0 |
| $1,500 | 7.0 | 9.8 | 45.1 |
| $3,000 | 14.1 | 19.6 | 90.3 |

Limits: payback assumes the customer stays that long. The strategy flags that low hiring volume may weaken retention, and no retention has been observed. Pilot and onboarding labour is not in the monthly CM; for a $500 pilot, if founder time is 10 hours at $60, labour is $600 and the pilot loses money by itself (`500 − 600 − AI cost`), which is acceptable only if it is treated as acquisition cost (add it to CAC).

Customer-side value (strategy section 7, illustrative): if a team measures 15 mentor hours saved at its own $60 per hour, that is $900 of capacity against $299. This is the customer's number to supply and is not realised cash savings. No saving is measured today.

## 7. Pilot offer (draft)

For the founder to edit. Nothing below is sent or approved.

- **Who:** a team from the ICP (docs/growth/research/icp.md) with a real learner starting, a named mentor and one service in JS/TS, Python or Java. Qualify with the screener in docs/growth/research/interview-guide.md.
- **Offer shape:** a 30-day guided pilot for one service and one learner. Price to test: $500 credited against a first subscription, plus a no-charge variant, so the interview can record which the buyer accepts or refuses.
- **What the buyer gets, only what exists today:** repository import and knowledge graph, learner chat grounded in retrieved code with cited file and line ranges, learning paths, GitHub-linked tasks and PR scoring, weekly and final reports. Mentor acceptance against a rubric and the mission object are not in the product yet. In a pilot they run on paper with the rubric in docs/growth/research/pilot-protocol.md, and the buyer is told that.
- **What the buyer gives:** repository access with written consent, a named mentor, a baseline interview, a short end-of-pilot interview, and written permission before anything is quoted.
- **Delivery constraints before a paid pilot:** the open security PRs in STATE.md are merged and the founder has set the required environment values; data handling for third-party AI providers is stated truthfully to the buyer (code excerpts go to the configured provider; use a paid-tier key); invoicing is manual because no billing exists.
- **Not offered:** SOC 2, SAML, private deployment, a time-saving percentage, a ramp-time guarantee, or unlimited usage. The strategy lists these as not verified.

## 8. What could not be measured

1. **Actual tokens.** `ai.ts` discards the provider `usage` field. No call, in any environment, has a recorded token count. All token figures in 4.2 are estimates from character caps at 4 characters per token. Ticket L2-27 (product and cost instrumentation) is the fix.
2. **Which provider and model production uses.** Depends on Vercel environment values I cannot see. NVIDIA is first in the summary and report order, and I found no public price for it.
3. **Real chat volume per learner.** No usage data exists. `T` is an assumption, and the chat route has no cap, so a heavy user is unbounded in principle.
4. **Index cost beyond LLM calls.** Repository clone or fetch, CPU parse time on Vercel, Postgres storage of `File.content`, and Vercel function time were not measured. Timing a real full sync on a fixture repository would give the compute figure.
5. **Reasoning-token overhead** on models that reason, and whether providers bill failed or truncated requests.
6. **Payment fees, support hours, CAC, retention.** No billing provider, no customers. These are placeholders.
7. **Whether the model names in `ai.ts` exist.** I did not call any provider. Model names such as `claude-sonnet-5-5` and `gemini-3.8-flash` were not verified beyond what the two fetched price pages state.

## 9. Method, so the founder can redo it

1. Run a search of `src/` for `callAi(` and for `fetch(` against `api.groq.com`, `generativelanguage.googleapis.com`, `integrate.api.nvidia.com`, `api.x.ai` and `api.anthropic.com`. Confirm the eight call sites in 4.1 and that no embeddings endpoint is called.
2. For each site, read the `maxTokens` and the input caps (`slice(0, n)`, `take`, the 2,500-character cut in `retrieve.ts`).
3. Convert characters to tokens at 4 per token, or paste real prompts into the provider's tokenizer.
4. Look up the model each task would use from the environment, then the price on the two pages in section 5.
5. Replace estimates with measured values: add a log of `data.usage.prompt_tokens` and `completion_tokens` in `callOpenAiCompatible`, run one full sync on a fixture repository and ten chat turns, and read the totals. Compare with the provider dashboard invoice.
6. Recompute section 6 using the formulas. The only free variables that move the answer are `T`, `h` and the provider route.

## 10. Open decisions for the founder

1. Which provider and tier will carry customer code (paid-tier only; the free tier uses content to improve products).
2. Whether to cap learner chat turns per week, since cost is otherwise unbounded.
3. Which billing unit to put in the first written offers (answer comes from the interviews, not from this file).
4. Whether to treat the $500 pilot as revenue or as acquisition cost in the margin view.
5. Confirmation that seat prices stay off public pages until billing exists (PR #23 as described in the brief; I did not find PR #23 in STATE.md, so I have not verified its contents).
