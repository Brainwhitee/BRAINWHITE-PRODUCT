Status: draft for founder review

# Discovery interview guide and pilot qualification (ticket L2-03)

Dated 2026-12-01. Preparation material only. No interview, screener or pricing probe in this file has been performed. No candidate has been contacted. The founder runs the interviews and sends any messages.

Ticket note: docs/plans/2026-11-19-layer-2-tickets.md names `docs/research/layer-2-discovery.md` and `layer-2-pilot-protocol.md`. The mandate places them under docs/growth/research/, so this file and pilot-protocol.md live here. Move them if you prefer the ticket paths.

Ticket done condition (L2-03): five eligible pilot candidates, or a documented segment change; each accepted pilot has a learner, a mentor, a comparable outcome definition and access consent. Ticket L2-04 uses section 8 of this guide.

## 1. Rules for the interviewer

1. Ask about what happened, not what would happen. Past behaviour: "Tell me about the last engineer who joined." Do not ask "Would you use...", "Would it help if...", "How much would you pay for...".
2. Do not pitch during the interview. Do not name Brainwhite features until section 8, and only then in the written offer.
3. No leading questions. Do not suggest the answer ("Is onboarding slow?"). Ask "How did the first month go?" and follow what they say.
4. Ask for specifics: names replaced by roles, dates, counts, durations, the artefact (ticket, PR, doc) they can point to.
5. Compliments are not data. Record them as "positive comment" and do not count them as purchase intent (ticket L2-04).
6. If a number is unknown to the interviewee, record "unknown" (section 5), not an estimate.
7. Stop recording and stop asking if the person asks to. Explain how notes are stored before starting (section 7).
8. Do not ask for repository access, credentials or customer data during discovery.

## 2. Qualification screener (5 minutes, before the full interview)

Source of criteria: strategy section 4 and docs/growth/research/icp.md. Size and stack limits are targeting assumptions, not market facts.

Ask, record the answer, do not coach it:

| # | Question | Qualifies if | Disqualifies if |
|---|---|---|---|
| S1 | Where does your code, issue and PR work live? | GitHub | GitLab, Bitbucket or self-hosted only; air-gapped requirement |
| S2 | Roughly how many engineers work in the company? | About 20 to 150 | Clearly outside the range (record the number) |
| S3 | Which languages does the service a new person would work on use? | JS/TS, Python or Java | Mainly other languages |
| S4 | Who has started, or is about to start, on an unfamiliar service in the last or next 60 days? Hire, transfer, contractor? | At least one real person, starting soon | None expected in 60 days |
| S5 | Who would help them, and do they have time set aside? | A named mentor or tech lead | No one available |
| S6 | What would you need from a vendor before code could be read by a third-party tool? (SOC 2, SAML, private deployment, other) | Nothing of those three is a precondition | SOC 2 report, SAML or private deployment required before a pilot (not verified as available, STATE.md) |
| S7 | Do you expect to rank or score individual employees from the tool? | No | Yes (strategy section 4 excludes this) |

Outcome: **eligible** (S1 to S7 pass), **ineligible** (record which question and the value), or **unclear** (a value is missing; list which). Never turn "unclear" into "eligible".

## 3. Interview script (30 to 40 minutes)

Open with: "I'm researching how engineering teams get people productive on unfamiliar code. I'm not selling anything today. I'll ask about what actually happened. Skip anything you can't share. Is it fine if I take notes? (Consent, section 7.)"

### A. Context

1. What is your role, and what does your team own?
2. Walk me through the last engineer who joined or moved onto your team. When did they start?

### B. Last three joiners (past behaviour)

For each of the last three, ask separately:

3. What was their first task? How was it chosen?
4. What happened in their first two weeks? Who did they spend time with?
5. When did they first deliver a change that someone else accepted without you or a senior rewriting it? How do you know the date? Is there a PR link or ticket?
6. How much time did you and others spend helping them in the first month? How do you know (calendar, chat, memory)? If memory, say so.
7. What did they get stuck on? What did you do then?
8. What did you try that did not work?

### C. Current workflow and tools

9. What do you use today to explain the architecture? Where does it live? When was it last updated?
10. The last time someone asked a question about the code that a doc should have answered, what happened?
11. Have you tried a tool or a process change for this? What happened? Why did you keep it or drop it?
12. Which AI assistants do the engineers already use day to day for code questions? (Record what they say, do not suggest tools.)

### D. Mentor burden

13. Who repeats the same walkthrough? When was the last time? How long did it take?
14. What did that time displace?

### E. Decisions and budget (past behaviour only)

15. The last time you bought a developer tool for the team, who decided? How long did it take? What did they need to see?
16. Who would sign for something that touches source code? What review does that go through?
17. What is the earliest date you could start with a real person on a real service? Who is the mentor?

### F. Close

18. Is there anything I should have asked about the last joiner that I did not?
19. Who else could I talk to who has onboarded engineers recently? (Do not ask for an introduction on the spot unless they offer.)
20. Next step: agree a concrete next step and date, or record that there is none (section 5).

Do not ask: "Would you pay for this?", "Is this a problem for you?", "How much time would you save?", "Do you think AI could do this?"

## 4. Probes that stay neutral

- "Can you say more about that?"
- "What did that look like on the day?"
- "Who else was involved?"
- "How did you find out?"
- "What happened next?"

Avoid echoing a product term back. Use the interviewee's words.

## 5. Fields to record per interview

One row per interview. Use `UNKNOWN` when the person did not know or did not say. Use `NOT ASKED` when you did not ask. Use `REFUSED` when they declined. These three are different values and must never be merged or left blank.

| Field | Definition | Allowed values |
|---|---|---|
| interview_id | Anonymised code, for example I-01 | text |
| date | Interview date | YYYY-MM-DD |
| segment | Company size band, code host, languages, role of interviewee (role title only) | text plus `UNKNOWN` |
| screener_result | Eligible, ineligible, unclear; failing question numbers | enum |
| actual_trigger | The real event that made onboarding urgent: hire date, transfer, incident, reorganisation. A past event, not a hypothetical | text, `NONE`, `UNKNOWN` |
| current_workflow | How the last joiner was actually onboarded: steps, tools, owners | text |
| task_class | Type of first real task (bug fix, small feature, test addition, config change) and service language | text, `UNKNOWN` |
| first_independent_change | Date and evidence of the last joiner's first change accepted without rework by a senior; evidence type (PR link, ticket, memory) | date or `UNKNOWN`; evidence type |
| mentor_burden | Direct help minutes or hours in the first month; source (calendar, chat log, memory) | number plus unit plus source, or `UNKNOWN` |
| tools_tried | What they tried, outcome, why kept or dropped | text |
| buying_authority | Who decides, who signs, review steps, typical timeline from past purchase | text, `UNKNOWN` |
| security_preconditions | Requirements before a pilot (SOC 2, SAML, private deployment, legal review) | list, `NONE`, `UNKNOWN` |
| upcoming_learner | A real person starting in the next 60 days: yes, no, unknown; start date; role title only | enum, date |
| named_mentor | Mentor available: yes, no, unknown | enum |
| next_step | Specific agreed action and date, or `NONE`. "Keep in touch" counts as `NONE` | text |
| positive_comments | Compliments, recorded separately and never counted as intent | text |
| interviewer_notes | Observations, with a marker for what was said versus inferred | text |
| consent_to_notes | Yes or no, how recorded | enum |

Pilot candidates also need the fields in section 6.

## 6. Pilot consent and baseline fields

Collect only after a candidate is eligible and agrees to a pilot. Pilot design: pilot-protocol.md.

### Consent record

| Field | Notes |
|---|---|
| organisation_consent | Written yes from someone with authority over the repository |
| repo_scope | Exact repository and service, default branch, paths excluded |
| access_method | GitHub App installation or other; who installs; scopes granted |
| learner_consent | The learner's written agreement to be measured and to have chat and PR activity used for the pilot |
| mentor_consent | The mentor's written agreement to log help time and apply the rubric |
| ai_provider_disclosure | Written statement of which third-party AI services receive code excerpts and question text, and the data-handling terms; sent by the founder, with the buyer's acknowledgement |
| retention_and_deletion | Agreed retention of imported code and derived data, and how deletion is requested |
| publication_consent | Separate, optional, and default no. Needed before any quote or story is used |
| consent_date and signatory role | Role title only in shared notes |

### Baseline fields (recorded before the learner starts)

| Field | Notes |
|---|---|
| comparable_history | For the last 1 to 3 joiners on comparable tasks: date of first accepted change, evidence link, mentor minutes, with source and `UNKNOWN` where absent |
| task_class | The task type the pilot learner will do, agreed with the mentor before start |
| learner_background | Experience level and prior familiarity with the service (self-reported) |
| mentor_baseline_estimate | Mentor's estimate of weekly help time on a comparable joiner, labelled as an estimate |
| access_ready | Machine, repository access, local setup working on day 0: yes, no, date |
| definition_agreed | Written definition of "independent first PR" signed off by the mentor (pilot-protocol.md) |

If no historical baseline exists, say so. Collect a prospective baseline or report raw outcomes without any improvement claim (strategy section 9).

## 7. Access and consent checklist

Before any repository is connected:

- [ ] Written consent from someone entitled to approve repository access
- [ ] Learner and mentor have each agreed in writing
- [ ] Repository and branch scope written down; secrets and excluded paths named
- [ ] The buyer has read what the product reads, stores and sends to AI providers, as stated truthfully (see business-model.md section 5 on free-tier key handling; use a paid-tier key for customer code). Do not repeat the removed claims "source never stored", SOC 2, SAML or supported-language claims beyond JS/TS, Python and Java
- [ ] The founder has confirmed required environment values are set and the open security PRs in STATE.md are merged before real customer code is imported
- [ ] Retention and deletion terms agreed
- [ ] Publication consent asked separately, default no
- [ ] A way to withdraw: the buyer, learner or mentor can end the pilot and request deletion at any time

Note for the interviewer, not for the buyer: do not ask for repository access during the discovery interview.

## 8. Pricing comprehension probe (ticket L2-04, only after the buyer has seen value or in a dedicated session)

Purpose: find out whether a qualified buyer understands each billing unit, and whether they will buy. Compliments do not count.

Steps:

1. Prepare two written one-page offers, dated and versioned: **Offer A (seat)** and **Offer B (service and mission allowance)**. Use figures from business-model.md section 3 as experiments; the founder fills the actual numbers. Keep wording neutral and the same length. Do not tell the buyer which one you prefer.
2. Send neither before the call unless the founder decides to. Show them in a shared screen or hand over a PDF. Randomise which is shown first and record the order.
3. Comprehension check, for each offer, ask: "In your own words, what would you be paying for each month? What happens if you add another new joiner? What happens in a month with no hire?" Record whether the answer is correct, partly correct or wrong against the written terms.
4. Capacity expectation: "How many learners and services would you expect to have active in the next 6 months?" Record the number or `UNKNOWN`.
5. Preference, as a past-behaviour question: "Which of the last tools you bought was priced like this? What happened at renewal?"
6. Explicit purchase decision. Ask for one of: **Accept** (will sign, with date and signatory role), **Accept with conditions** (list them), **Decline** (reason), **Defer** (named decision date and who decides), **No decision** (say why). A refusal is a result. Record it with the reason, never rewrite it as "interested".
7. Record: offer version, unit explained correctly (yes, partly, no), objections, support assumptions the buyer expects, cap understanding, decision, date.

Counting rule for L2-04: count only explicit decisions from qualified buyers. Done condition from the ticket: at least three explicit purchase decisions, including refusals. Recurring pricing stays provisional until reuse is demonstrated.

## 9. Anonymisation rules

1. Notes use an interview code (I-01). The key linking codes to names and companies is kept in one separate private file outside the repository. The repository is public: never commit names, emails, company names, repository URLs or any detail that identifies a person or company.
2. Role titles are allowed, for example "engineering manager". Names and handles are not.
3. Company descriptions use bands: "about 60 engineers", "seed-stage SaaS". Do not include location, customer names or product names if they identify the company.
4. Remove or generalise quotes that identify someone. Quote only with permission, and only the words said.
5. Do not store recordings in the repository. If a call is recorded, the interviewee agreed first, and the recording stays off the repository.
6. Source code, secrets and customer data seen during a pilot are not copied into notes.
7. Anything uncertain is recorded as `UNKNOWN`, not guessed.
8. Findings go under docs/growth/research/ only in anonymised form and marked `Status: draft for founder review`.

## 10. Success and stop criteria

Honest status: none of this has been performed. Interviews so far: 0. Qualified candidates: 0. Pilots: 0.

Thresholds below come from the strategy (sections 9 and 12) and are decision rules, not market benchmarks. The sample is small and gives directional evidence, not proof.

### Success for this discovery round

- At least five interviews with companies that pass the screener, recruited beyond the founder's closest contacts as soon as practical
- Each completed record has no blank fields: values are filled, `UNKNOWN`, `NOT ASKED` or `REFUSED`
- At least five eligible pilot candidates, each with a real upcoming learner, a named mentor and an agreed next step (ticket L2-03 done condition)
- For the pricing probe: at least three explicit purchase decisions, refusals included (ticket L2-04)

### Signals that support the thesis

- Several interviewees describe a specific recent joiner, a date for the first independently accepted change, and mentor time they can point to
- Several name the repeated walkthrough without being led to it
- A buyer with authority names a concrete next step and date

### Signals against the thesis (record, do not explain away)

- Interviewees cannot name a recent joiner or a date for first independent delivery, or say general AI assistants already cover it
- Mentor time is described as small or unmeasured, and no one wants it measured
- The buyer will not give repository access or requires SOC 2, SAML or private deployment first
- The only positive responses are compliments with no next step

### Stop or change segment

- After 10 screened companies, fewer than 3 are eligible: revisit the ICP before more outreach
- After 5 qualified interviews, fewer than 2 describe a real, recent, costly onboarding event: write the evidence in the brief and propose the better problem (mandate honesty rules)
- Explicit refusals dominate the pricing probe for both offers: do not build billing; revisit the offer and the problem

### Reporting

Report all interviews, all exclusions and all failures, with sample size. Do not report percentages from fewer than 10 interviews. Do not exclude failed pilots from any denominator.
