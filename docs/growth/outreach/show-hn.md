Status: draft for founder review

DRAFT, never sent. Founder reviews and sends.

# Show HN draft

Do not post until launch-checklist.md is complete and the app is deployed and usable by a stranger. As of 2026-12-01 several fixes are in open pull requests and production migrations are pending (STATE.md). Show HN expects something people can try. If a visitor cannot sign up and connect a repository, hold this post.

Check the current Show HN rules yourself before posting: https://news.ycombinator.com/showhn.html (I did not fetch it for this draft). Do not ask people to upvote.

## Title

Show HN: Brainwhite, onboarding engineers onto unfamiliar code from a GitHub repo

(Under 80 characters is safer. Alternative: "Show HN: Brainwhite, a learning path and code map for new engineers".)

## Link

[Founder to supply the live URL. Use a page a stranger can reach without a sales call.]

## First comment (post immediately after submitting)

> I'm [founder name]. I'm building Brainwhite, and it is early. There are no customers and no paying users yet.
>
> The problem I think exists: when someone joins a team or takes over a service, a senior engineer explains the same architecture again, and the manager decides "ready" without a shared test. I'm not sure it is as large as I believe. Public data on it comes from big companies, and generic AI assistants may be shrinking it.
>
> What works today, in code, not yet proven with real teams:
> - Connect a GitHub repository (GitHub App).
> - It parses JS, TypeScript, Python and Java and builds a graph of modules, files, symbols and imports.
> - A learner can ask questions and get answers that cite file and line ranges.
> - A manager can build a learning path and assign tasks. Pull requests tied to a task are tracked, with a heuristic score that is a coaching signal, not a measure of skill.
> - Weekly and final progress reports.
>
> What does not exist yet: a flow where a mentor formally accepts a first pull request against a rubric with evidence. That is the part I most want to build, and I'd rather learn whether it matters before I finish it. There is no billing, no SOC 2, no SAML, and no support for other languages.
>
> Data handling: indexed file content is stored in the database, and code excerpts are sent to a third-party AI provider to answer questions. [Founder: confirm the current provider and key tier, and edit this line to match exactly. Free-tier keys must not carry customer code.]
>
> What I'd like from you: if you have onboarded an engineer onto an unfamiliar service in the last year, tell me what took the senior engineer's time, and how you decided the person could work alone. I'd also like to hear where this would not help.
>
> [Contact address or reply here.]

About 270 words.

## Likely questions and honest answers (prepare, do not paste)

- "How is this different from Copilot or Cursor chatting with the repo?" Chat with a repo is not the differentiator and I do not claim it is. The bet is the learning path plus a human acceptance step. The acceptance step is not built.
- "Where does my code go?" Answer exactly per the data-handling line above.
- "Is it open source?" [Founder: the repository is public per the operating charter, but check the licence file and say what it allows. I have not checked.]
- "Pricing?" Not set. Any figure is an experiment (strategy section 7). Do not state a price unless you have decided one.
- "Do you have customers?" No.

## Do not say

- Any time-saved or ramp-time number.
- That it is "secure", "private" or "SOC 2" without the exact, checked facts.
- "AI-powered" as a selling point. Say what it does.
