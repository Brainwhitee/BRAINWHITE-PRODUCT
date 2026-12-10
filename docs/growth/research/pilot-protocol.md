Status: draft for founder review

# Pilot protocol (ticket L2-03)

Dated 2026-12-01. A design, not a record. No pilot has been run, no customer enrolled and no baseline collected. Companion: interview-guide.md (screener, consent and baseline fields) and business-model.md (offer, cost).

## 1. Purpose

Find out whether a real engineer, using Brainwhite on one real service, delivers a first pull request that a mentor accepts as independent, and how much mentor time that took compared with a recorded baseline. Small samples give directional evidence, not causal proof.

## 2. What the product can support today

Present in the repository: repository import and knowledge graph, learner chat with cited file and line ranges, learning paths, GitHub-linked tasks, PR scoring (heuristic coaching signals), weekly and final reports. Not built (STATE.md "Next up"): the mission object, evidence submission and mentor acceptance flow (L2-13, L2-19, L2-21, L2-22). In the first pilots those steps run on paper and in GitHub, using the rubric below. Say so to the buyer.

## 3. Entry conditions

- The buyer passed the screener and signed the consent record (interview-guide.md sections 2, 6, 7)
- A named learner and mentor, both agreed in writing
- One repository, one service, a task class agreed before the learner starts
- The open security PRs in STATE.md are merged and required environment values are set, before any real customer code is imported
- A baseline is recorded (section 4), or the lack of one is written down

## 4. Baseline (before day 0)

Record per interview-guide.md section 6:

- For the last 1 to 3 comparable joiners: date of first change accepted without senior rework, evidence link, mentor help minutes and their source (calendar, chat, memory), `UNKNOWN` where absent
- Task class, learner background, mentor's weekly-help estimate (labelled an estimate)
- Day-0 readiness: machine, repository access, local setup working

If no history exists, collect a prospective baseline for the pilot and report raw outcomes without an improvement figure.

## 5. Definition of an independent first PR

A pull request counts as an independent first PR only if all of the following hold. The mentor signs this definition before the learner starts.

1. **Real work.** The PR changes the agreed service in the customer's repository, linked to a real issue or ticket of the agreed task class. Not an exercise, not a documentation-only change unless that was the agreed class.
2. **Learner-authored.** The learner wrote the code. A mentor or another engineer did not write, dictate or rewrite the change. Reviewer comments and requested changes are allowed and expected.
3. **Questions allowed, logged.** The learner may ask people and use tools, including Brainwhite chat. Each direct mentor help session is logged with minutes. Help that supplies the solution counts against independence.
4. **Accepted by the mentor against the rubric** (section 6), recorded with the date and a short reason. A merged PR alone does not qualify. CI status is recorded but does not decide acceptance.
5. **Explanation.** The learner explains the design and test decisions in writing or verbally to the mentor, who records whether the explanation was adequate.
6. **Not reversed.** If the change is reverted for a defect in the learner's work within the observation window, record acceptance as reversed.

The strategy's north-star candidate is "missions accepted as independently completed by a mentor, with linked evidence" (strategy section 9). This definition operationalises that for a paper pilot.

## 6. Mentor rubric (proposal for the founder and the mentor to adjust)

The mentor scores each criterion `Met`, `Not yet` or `Cannot judge`, and writes one sentence of evidence. Based on the four areas named in ticket L2-21. This is a human judgement. It is not an AI competence score, and PR heuristic scores (`score.ts`) are coaching signals, not evidence of competence (strategy section 2).

| Criterion | Met means |
|---|---|
| Code-flow explanation | The learner correctly traces how the change fits into the service and names the affected callers or modules |
| Testing | The change includes tests or a stated, reasonable verification, and the learner can explain what they cover |
| Safe change | The change is scoped to the task, avoids unrelated edits, and the learner identified risks or what could break |
| Escalation | The learner asked for help at sensible points and raised uncertainty, instead of guessing silently or stalling |

Accepted as independent: all four `Met`, or the mentor records an explicit reasoned override. `Cannot judge` blocks acceptance until resolved. Record the mentor's reason either way. The rubric does not rank people and is not shared as an employee score.

## 7. Measurement

| Measure | How | Source | Caveat |
|---|---|---|---|
| Time to first accepted contribution | Date of assignment start to date of mentor acceptance; compare with the baseline for the same task class | Mentor log, PR timestamps | Task difficulty varies; compare only like with like |
| Independent delivery | Section 5 and 6 satisfied: yes, no, or not reached | Mentor record | A single case |
| Mentor burden | Sum of logged direct help minutes per week and in total | Mentor log | Self-reported unless taken from calendar |
| Setup friction | Minutes and blockers from day 0 to a working local setup | Learner and mentor log | Excludes external approval delays; track separately |
| Learner use | Chat questions per week, items completed | Product data (`ChatMessage`, progress) | Activity is not understanding |
| Learner confidence | Short 1 to 5 self-rating at weeks 1 and end, with a free-text reason | Learner survey | Self-report |
| Cost | AI tokens and calls for the pilot, once usage logging exists (business-model.md section 8) | Provider invoice | Until then estimates only |
| Founder support time | Minutes the founder spent on this pilot | Founder log | Needed for the margin model |

Record failures, exclusions and unknowns. Do not drop a pilot that failed from the denominator. Keep raw data anonymised (interview-guide.md section 9).

### Check-ins

- Day 0: baseline confirmed, access working, definition signed
- Weekly 15 minutes with the mentor: help minutes, blockers, learner status
- End: mentor acceptance decision, learner explanation, short end-of-pilot interview, and the purchase decision conversation (interview-guide.md section 8)
- Follow-up: if a next real joiner or transfer arises within 60 days, record whether the customer used the product again. A customer without a new eligible event is not a reuse failure (strategy section 8)

## 8. Success and stop criteria for the pilot set

From strategy sections 9 and 12. Decision thresholds, not market benchmarks.

- Setup: at least 4 of 5 guided pilots reach a fresh indexed repository
- Independent delivery: at least 4 of 5 pilots complete one mission
- Mentor burden: directional improvement of about 25 percent at the median against baseline, reported with sample size and recall limits
- Commercial: at least 3 of 5 qualified pilots accept a written paid offer after seeing value
- Go: reliable supported-scope journey, no access leaks, at least four completed pilot missions, three buyers accepting the written offer
- Stop broad expansion: founder intervention dominates, buyers cannot explain recurring value, or outcomes cannot be measured well enough to show benefit. Then fix or reposition before building further

## 9. What not to promise

- No time-saving or ramp-time figure, percentage or guarantee. The strategy says not to publish a 75 percent claim without evidence, and no saving has been measured
- No guarantee that the learner will deliver, or deliver by a date
- No SOC 2, SAML, private deployment or certification
- No claim that code is never stored or never leaves the company's boundary. Code excerpts go to the configured AI provider and indexed file content is stored in the database; describe the actual flow (business-model.md section 5)
- No language support beyond JS/TS, Python and Java as the parser map shows, and the first scope is one JS/TS service
- No claim that PR scores or chat activity measure competence
- No automatic mentor acceptance, mentor-effort numbers, or reports the product does not yet generate
- No unlimited usage or fixed prices before the founder approves them. Pilot prices are experiments
- No public case study or quote without separate written consent
- No uptime or support-response commitment beyond what the founder can actually keep

## 10. Roles

- **Founder:** runs interviews and the pilot, sends all messages, holds the consent records and the key linking anonymised codes to organisations
- **Mentor:** logs help minutes, applies the rubric, records the acceptance decision
- **Learner:** works the task, explains the change, completes the confidence survey
- **Agent:** prepares materials only, does not contact anyone, does not access customer systems
