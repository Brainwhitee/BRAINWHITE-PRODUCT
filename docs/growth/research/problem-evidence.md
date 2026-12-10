Status: draft for founder review

# Problem evidence: onboarding to unfamiliar code, mentor time, and readiness

Retrieved: 2026-12-01. Track B of docs/ops/MANDATE.md.
Thesis under test (docs/plans/2026-11-19-layer-2-strategy.md, MANDATE.md): when an engineer joins or takes over an unfamiliar service, senior engineers lose weeks to repeated walkthroughs, and the manager has no evidence of when the engineer can work alone.

Method: each source was opened on the retrieval date unless the entry says otherwise. Quotes are exact and short. Numbers are copied from the source, not recomputed. Vendor claims are labelled as vendor claims. Strength labels mean how well the source supports the specific claim it is listed under, not how good the source is in general.

- strong: large or systematic sample, method visible, source has no product to sell on the result.
- medium: real data or real study, but one company, self-reported, secondhand, or a conflicted source.
- weak: anecdote, vendor marketing, or a small self-selected sample. Use as colour only.

## Summary of what the evidence shows

| Claim in the thesis | Verdict | Best source |
|---|---|---|
| New engineers take a long time to become effective on an unfamiliar codebase | Supported | DX (400 companies), Microsoft study, Spotify |
| Mentors are central to ramp-up and their absence costs time | Supported | Microsoft studies |
| Senior engineers lose weeks per hire to walkthroughs and questions | Not verified. No rigorous public measurement of mentor hours per hire was found | none |
| Managers lack evidence of when an engineer can work alone | Partly supported. Managers define independence informally and the standard metric does not measure understanding. No survey of managers saying they lack evidence was found | Microsoft study, DX caveat |
| The problem is acute at 20-150 engineers | Not tested. Every quantitative source is from a large organisation | none |

## Findings with sources

### F1. Time to 10th pull request is a measured ramp-up metric, and large datasets put it at 33 to 91 days

Source: DX, "Developer ramp-up time continues to accelerate with AI". https://getdx.com/blog/developer-ramp-up-time-continues-to-accelerate-with-ai/
Strength: strong for the level of the metric; medium for any causal reading.

- Sample: random sample of 400 companies, October 2025 to February 2026, organisations with 500+ developers, tech and non-tech.
- Result: "the current average Time to 10th PR across our dataset is 33 days, down from 39 days in Q4 2025."
- DX's own limit on the metric: "Time to 10th PR is a narrow measure." The post says it does not tell us about change quality, rework, or "the depth of understanding new hires have of the systems they're touching."

Source: DX, "AI cuts onboarding time in half for new hires in the enterprise". https://getdx.com/blog/ai-cuts-developer-onboarding-time-in-half/
Strength: medium (six multinational enterprises, observational, DX sells measurement software).

- Result: engineers using AI daily reached the 10th PR in 49 days against 91 days for peers without AI. Weekly and monthly users: 73.5 and 84 days.
- Quote: "Half of new hires who don't use AI tools still haven't reached 10 PRs after 3 months of work."

Corroboration, secondhand: Atlassian's recap of DX data says time to merge a 10th PR fell about 57-58% since early 2024, "from roughly 70 days down to 30 days". https://www.atlassian.com/blog/ai-at-work/measuring-and-orchestrating-ai-across-the-full-engineering-lifecycle (reports DX's Q2 2026 data). Strength: weak, because it repeats DX and the 70-day baseline differs from DX's own post.

What this does not prove:
- It does not show senior or mentor time. It measures the new hire's PR count.
- It covers organisations of 500+ developers. Nothing here speaks to 20-150 engineers.
- It does not separate a new hire from an internal transfer.
- The AI-usage comparison is observational. Engineers who use AI daily may differ in other ways.
- Reaching 10 PRs is not the same as being able to work alone, and DX says so.

### F2. A Microsoft interview and survey study: managers treat independence as the end of onboarding, and define it informally; mentors matter

Source: Sajnani, Kelly, Herzig (Microsoft), "A Case Study of Onboarding in Software Teams: Tasks and Strategies", arXiv 2103.05055. https://arxiv.org/html/2103.05055
Strength: strong for what developers and managers at Microsoft report; the paper is a preprint and I did not check where it was published.

- Method: interviews with 32 developers who had moved into a new team and 15 managers, then surveys of 189 developers and 37 managers. The paper says it covers new hires and internal transfers.
- On readiness: "Ten managers considered independence as a final checkpoint for onboarding." The paper says independence is indicated by "answering customer questions, driving complex features, contributing new ideas, and more". Two managers quoted in the paper give different timelines. One expects someone who "should be able to work independently" at six months. In the sections I read (introduction, methods, learning/confidence/social findings, strategies) the paper does not describe a shared test or evidence standard for independence. I did not read its discussion and survey sections.
- On mentors: of 18 participants who had a mentor or onboarding buddy, 14 found the mentor helpful. Mentors "help new developers solve problems, master development tools and processes, and find useful resources."
- On duration: the introduction states "Onboarding could take over six months", citing earlier work, "even for developers from within the company". This is a citation, not a finding of this study.

Source: Rastogi, Thummalapenta, Zimmermann, Nagappan, Czerwonka (Microsoft), "Ramp-up Journey of New Hires: Tug of War of Aids and Impediments", as summarised by DX. https://newsletter.getdx.com/p/onboarding (DX's summary page; I did not open the paper). A related abstract is at https://www.microsoft.com/en-us/research/publication/ramp-up-journey-of-new-hires-do-strategic-practices-of-software-companies-influence-productivity/.
Strength: medium, because I am relying on DX's summary of a large Microsoft study.

- DX quotes the paper: "software developers who were not assigned mentors experienced that absence of mentor resulted in significant loss of time."
- DX's summary says missing documentation, access and permissions, dependencies and legacy code each increased time to first check-in for most product groups.

What this does not prove:
- It is one very large company. Practices at a 50-engineer GitHub-first company may differ.
- It shows mentors help new hires. It does not measure how many hours the mentor loses.
- "Managers define independence in different ways" is an inference from the paper's examples. The paper does not say managers lack evidence or want a rubric.

### F3. Stack Overflow 2024: knowledge-seeking costs time, and managers spend a lot of time answering questions

Source: Stack Overflow Developer Survey 2024, Professional Developers section. https://survey.stackoverflow.co/2024/professional-developers
Strength: strong for general knowledge friction among professional developers; weak as evidence about onboarding.

- Sample: "Roughly 29K professional developers" answered this section.
- "61% of all respondents spend more than 30 minutes a day searching for answers or solutions to problems." The question includes asking a colleague and waiting for a response.
- "People managers spend a lot of time answering questions: 61% spend more than 30 minutes a day answering questions."
- "30% of developers say knowledge silos impact their productivity ten or more times per week."

What this does not prove:
- None of these figures is about new hires or unfamiliar services. They describe everyday work.
- It cuts against a strong reading too. The page says "70% of respondents agree or strongly agree that they know where to go to find answers", and 45% agree knowledge silos are a nuisance. So most respondents did not report a severe knowledge problem.
- Self-reported time, and 30 minutes a day is a low threshold.

### F4. Spotify measured time to 10th PR and found it long at scale

Sources: InfoQ report of a QCon London 2024 talk by Spotify's Pia Nilsson. https://www.infoq.com/news/2024/04/qcon-london-backstage-plugins/ (opened). Spotify Engineering, "How Backstage Made Our Developers More Effective". https://engineering.atspotify.com/2021/09/23/how-backstage-made-our-developers-more-effective-and-how-it-can-help-yours-too/ (could not open: TLS certificate error from the fetch tool; the text below is from the search-result snippet only).
Strength: medium (one company, self-reported, 2017-era data).

- InfoQ: onboarding measured as days to a new starter's tenth merged PR, "which was as high as 60 days."
- Spotify post snippet: "over 60 days" during a hiring surge. The Backstage project announcement (https://backstage.io/blog/2020/03/16/announcing-backstage/, text from search snippet) claims a "55% decrease in onboarding time" after adopting Backstage. That is a vendor claim by the product's makers.

What this does not prove:
- The cause was largely tooling and discoverability at a company of about 3,000 engineers and many autonomous teams. That is not a 20-150 engineer company.
- It says nothing about senior time. The fix was a service catalogue, not code explanation.

### F5. Vendor survey: readiness and ramp-up are estimated by gut feel

Source: Swimm co-founder, "Engineer Onboarding: The Ugly Truth About Ramp-Up Time", HackerNoon, 25 Sep 2020. https://hackernoon.com/engineer-onboarding-the-ugly-truth-about-ramp-up-time-7e323t9j
Strength: weak. Swimm sells onboarding software and is a competitor (docs/plans/2026-11-19-layer-2-strategy.md section 3). The sample is "over 80 engineers and engineering managers", self-selected, method not published.

- Reported finding: it takes "on average, 3-9 months" to fully ramp up.
- On measuring: the post suggests "Use your gut" as one way to estimate ramp-up, and says most managers and mentors it spoke to "could give us an estimated range."

What this does not prove:
- No sample design, no distribution, and the 3-9 month figure is a vendor's survey of its own audience.
- Estimating by gut is the vendor's recommendation, not a measured finding that managers lack data.

### F6. Hacker News threads: anecdotes about repeated walkthroughs and about how fast a first PR should come

Source: Ask HN, "Engineering managers, how do you onboard new hires?" https://news.ycombinator.com/item?id=36029409
Strength: weak (anonymous comments).

- One commenter describing their time as a manager: "have a scheduled time block each week of a few hours for general Q&A." They explain the codebase at a whiteboard for as long as the new hire wants. This is an example of the repeated walkthrough, from the manager's side. It is one person's account.
- Another commenter: "If the new person does not ship their first PR the second day something is terribly wrong with your plan." Several replies disagree, and several describe credentials and setup taking a week or more.

Source: HN comment thread on onboarding documents. https://news.ycombinator.com/item?id=45333182
Strength: weak.

- "I've had to spend up to two weeks tracking people down to find out what access group I need". The writer is a new hire. The cost they describe is access and stale docs, not code understanding.

What these do not prove:
- Anonymous, unrepresentative, and the threads disagree on how long onboarding should take.
- Not about taking over a specific service, and not about senior time in any measured way.

### F7. Confidence gap with AI-assisted code navigation (recap of DX data)

Source: Atlassian, "Measuring and orchestrating AI across the full engineering lifecycle". https://www.atlassian.com/blog/ai-at-work/measuring-and-orchestrating-ai-across-the-full-engineering-lifecycle
Strength: weak. This is a conference-session recap on a vendor blog, relaying DX's Q2 2026 data. I did not see DX's original report.

- Quote: "Engineers can navigate code faster, but they trust the resulting changes less." The page says maintainability sentiment rose while change confidence fell by twice that amount.

What it does not prove:
- It is about all engineers using AI, not new hires. It suggests that faster navigation does not by itself give confidence in a change. It does not show that managers lack evidence of readiness.

### F8. Stripe Developer Coefficient (adjacent, not about onboarding)

Source: ADT Magazine summary of Stripe/Harris Poll "The Developer Coefficient" (2018). https://adtmag.com/articles/2018/09/10/developer-survey.aspx (summary of the report; I did not open the Stripe PDF).
Strength: weak for this thesis.

- "In an average 41.1-hour developer work week, 13.5 hours is devoted to addressing technical debt, while 3.8 hours is spent fixing bad code." Surveyed more than 1,000 developers and more than 1,000 C-level executives in the US, UK, France, Germany and Singapore, sponsored by Stripe.

What it does not prove: nothing about onboarding, unfamiliar services or mentoring. It is the figure often cited for "developer time lost", so the founder will likely meet it. Do not use it as evidence for this problem.

## Sources opened and not used

Reason given so the founder does not re-research them.

- Keypup, "The Ramp-Up Tax" (https://www.keypup.io/blog/ramp-up-tax-engineer-onboarding-time-to-productivity). Vendor marketing. The thread quotes are presented as "representative" with no links, and the case studies are unnamed and unverifiable.
- developeronboardingcost.com. The page states its figures come from "this site's cost model" and that "No primary study measures that lift for engineers" (for structured-onboarding savings). The "22% mentor tax" and "15-20 hrs mentor peak" figures are model outputs, not measurements.
- glue-ai.hashnode.dev, "How We Reduced Developer Onboarding from 6 Months to 6 Weeks". Unnamed company, anonymised, and written by a vendor of codebase tooling. The "20% of senior engineer time" figure is from this post only.
- Several other blog posts found in search results (for example "14 hours/week" and "15-20 hours answering basic questions") state figures with no method or named source. I did not open them and did not use them.
- Reddit. I could not retrieve Reddit threads with the tools available, so no Reddit thread is cited. Any Reddit quote seen in secondary articles is unverified.

## Assessment: does the evidence support the thesis?

Summary: partly. The evidence supports "onboarding to unfamiliar code is slow and mentor-dependent". It does not yet support "senior engineers lose weeks per hire", and it gives only indirect support to "managers lack evidence of readiness". It also contains a real threat to the problem as phrased.

What the evidence supports
1. Ramp-up is long and measurable. DX's 400-company sample puts the average at 33 days to a 10th PR, and its earlier six-enterprise cut shows 91 days without AI. Spotify reported 60+ days. Microsoft interviewees describe six-month horizons.
2. Mentors are central. In the Microsoft work, mentored hires were helped and unmentored hires lost time. That implies the mentor is a real dependency, which is the premise of the champion in strategy section 4.
3. "Independent" has no common definition. Microsoft managers treat independence as the end-point and describe it with different examples. DX says its own metric does not capture understanding. This is consistent with the claim that readiness is judged informally. It does not prove managers want an explicit rubric.

What the evidence does not support
1. The size of the senior-time cost. No rigorous public study of mentor or senior hours per new hire turned up. The numbers that do exist (a "20%" case, "15-20 hours", "14-22 hours a week") come from vendors or unnamed examples with no method. The claim "weeks of senior time" in the mandate is currently an assumption. Stack Overflow shows managers spend time answering questions, but not because of onboarding.
2. The manager-evidence gap. No survey of engineering managers saying they cannot tell when a hire is ready was found. The nearest evidence is indirect (F2, F5, F7).
3. The target company size. Every dataset above is from organisations with hundreds or thousands of engineers. The 20-150 engineer segment is an assumption (strategy section 4 says so itself).
4. Service takeover and internal transfer. Only the Microsoft study covers transfers, and it does not isolate them. Nothing found measures an engineer taking over a specific service.

Evidence that cuts against the thesis
1. Generic AI assistants are shrinking the "unfamiliar code" part. DX reports average time to 10th PR falling from 91 days (no AI) to 49 (daily AI) in one cut, and to 33 days across 400 companies by April 2026. DX also says organisations now guide developers to use AI "to ask questions about the codebase". If new hires already get most of the walkthrough from a general assistant, "less senior time repeating architecture walkthroughs" is a smaller, shrinking pain, and a product centred on code Q&A is a feature of tools the buyer already has. This matches the strategy's own warning that chat with your codebase is not differentiated (section 3).
2. Not everyone reports the pain. Stack Overflow: 70% know where to find answers and fewer than half call knowledge silos a nuisance. HN commenters disagree on whether a slow first PR is normal or a sign of dysfunction.

What survives
The remaining open problem in the sources is not code comprehension. It is verifying understanding. DX states that 10th-PR time says nothing about "the depth of understanding", and the Atlassian recap of DX data reports lower change confidence as navigation gets faster. That points toward the strategy's differentiator (mentor acceptance against a rubric, with evidence), and away from speed claims. It rests on thin evidence: two statements from DX and one weak recap. Treat it as a hypothesis to test in interviews, not a finding.

Recommendations for the founder
1. Do not publish a time-saved or hours-saved figure anywhere until a pilot measures it. No source above supports one for this product or this segment.
2. In interviews (docs/growth/research/interview-guide.md), ask for the last three joiners and record mentor hours, first accepted PR date, and how the manager decided the person was ready. That fills gaps 1 and 2 above.
3. Test the claim "a general AI assistant is not enough" directly: ask what the new hire used, and what the mentor still had to do.
4. If interviews show mentor hours are small and managers feel confident in readiness, the evidence will contradict the thesis. Per MANDATE.md, say so in the brief and look at a different problem.
5. Product claims in outreach can cite F1 and F2 for the existence of slow ramp-up. They should say "large-company data" and not imply it applies to a 50-engineer team.

Content was rephrased for compliance with licensing restrictions, except for the short quotes shown in quotation marks.
