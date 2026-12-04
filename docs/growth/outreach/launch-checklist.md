Status: draft for founder review

DRAFT, never sent. Founder reviews and sends.

# Launch checklist: run this before sending anything

I am not a lawyer and this is not legal advice. The legal items below are prompts for you to check with counsel for your own situation and recipients' countries. I did not fetch or verify any regulation text for this file.

## 1. Product readiness (do not send until yes)

- [ ] The open fixes in docs/ops/STATE.md are merged in the stated order, and the production migration and secrets in "Needs founder" are done.
- [ ] A stranger can sign up, connect a test repository and reach a learning path on the production URL. Walk it yourself on a fresh account.
- [ ] The public pages make no claim the code does not back (STATE.md item 9: security page wording needs your read).
- [ ] AI provider for customer code is on a paid tier. A free-tier key must not see customer code (business-model.md section 5).
- [ ] You can state, in two sentences, where a customer's code is stored and which third party receives excerpts.

## 2. Verify each recipient (one row per company)

- [ ] Company has a public GitHub organisation or a page naming GitHub (URL recorded).
- [ ] Engineer headcount is stated on a source page and falls in 20 to 150 (URL recorded). A "small team" statement is not enough.
- [ ] A current engineering role or a public team change exists (URL and date recorded). An old evergreen listing is not a why-now fact.
- [ ] The main stack includes JS/TS, Python or Java.
- [ ] None of the disqualifiers in icp.md applies (SOC 2, SAML or private deployment required; GitLab only; air-gapped).
- [ ] The recipient's role is right (engineering manager, Head of Engineering, CTO, or a tech lead as champion). Name and address come from the company's own public pages or a source you are allowed to use.
- [ ] The personalised fact in the email is still true today. Re-open the page on the day you send.
- [ ] Each email's claims match the "Claims these emails make" table in company-emails.md. Remove any sentence you cannot back.

## 3. Consent for repository access

- [ ] No repository access is requested in a first email. Ask only for a conversation.
- [ ] Before any repository is connected: written consent from someone authorised to grant it, naming the repository, what is read and stored, which AI provider receives excerpts, how long data is kept, and how to delete it.
- [ ] The consent record is stored by you. Customer data does not enter docs/ or the public repository (the repo is public).
- [ ] Learner and mentor both agree in writing to take part (pilot-protocol.md section 3).
- [ ] No quote, name or result is used publicly without separate written consent.

## 4. Unsubscribe and law basics (check with counsel)

Items to confirm with counsel before cold email, not conclusions:
- [ ] US recipients (CAN-SPAM): accurate sender identity and subject line, a valid physical postal address, a clear way to opt out, and honouring opt-outs promptly. Confirm the current requirements and the penalty exposure.
- [ ] EU and UK recipients (GDPR, ePrivacy, PECR): whether cold email to a business contact is allowed, what lawful basis applies, and what notice you must give about how you got their details. Rules differ by country and by whether the address is personal or corporate. If unsure, do not send to those regions.
- [ ] India and other countries: check local rules before sending.
- [ ] LinkedIn: confirm its user agreement allows your connection and message pattern. Do not use automation tools.
- [ ] Every email carries the opt-out line ("Reply no and I won't write again") and a real reply path. You honour a "no" the same day and never write to that address again.
- [ ] You keep a suppression list (section 7) and check it before every send.
- [ ] Your privacy notice states what you hold about prospects (name, role, work email, source of the fact) and how long. Keep only what you need.
- [ ] No purchased lists. No scraping personal data.

## 5. Who sends from which address

Decide and write down before sending:
- [ ] Sender: the founder, by name. Agents never send.
- [ ] From address: a company domain address you control, not a personal inbox and not a shared alias nobody reads. [Founder to fill in the address.]
- [ ] The domain has SPF, DKIM and DMARC set up and passes a test message (check with your mail provider's tool). I did not verify any DNS record.
- [ ] Start with a small daily volume, and increase slowly. [Founder sets the number.]
- [ ] Replies go to a mailbox you read daily. You answer within [founder sets, for example 1 working day] or you say you will not.
- [ ] The signature has your name, role, company and the postal address counsel requires.
- [ ] Do not use the app's transactional email (Resend) for outreach. It is configured for product mail, and cold outreach from it can damage deliverability. This is a recommendation, not a verified fact about the setup.

## 6. Show HN and other public posts

- [ ] Section 1 is fully checked. A stranger can try the product.
- [ ] Read the current Show HN rules yourself. Do not ask for upvotes. Do not use multiple accounts.
- [ ] You can reply to comments for several hours after posting.
- [ ] The first comment states stage honestly: no customers, no billing, mission and acceptance flow not built.
- [ ] No claim of SOC 2, SAML, other languages, saved time or customers.

## 7. What to log (keep outside the public repository)

For each recipient, one row in a private sheet:
- Date and time sent, step number, channel, from address.
- Company, recipient role (name only if you hold it lawfully), source URLs for the three verification facts and the date you re-checked them.
- Which email template and which claims were included.
- Reply, date, and category: interested, not now, not a fit, no, unsubscribe, no reply.
- Suppression status. Add every "no" and unsubscribe immediately.
- Consent record location, if a pilot starts.
- Founder minutes spent (feeds the margin model in business-model.md).
- What you learned in each conversation, anonymised (interview-guide.md section 9).

Record failures and non-replies too. Do not report a reply rate until you have a count of everyone you sent to.

## 8. After sending

- [ ] Check bounces and replies daily for the first week.
- [ ] Stop the sequence for any recipient who replies, in any way.
- [ ] After the first batch, review: replies, opt-outs, any complaint. Pause if there is a complaint or a spam flag.
- [ ] Update docs/ops/STATE.md "Growth" with counts only (sent, replied, calls booked). No names.
