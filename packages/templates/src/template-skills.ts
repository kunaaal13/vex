/**
 * The `SKILL.md` text the built-in templates bundle, written to the bundled `writing-for-agents`
 * skill: the description is a context pointer (leading word first, one trigger per branch), each
 * step ends on a completion criterion, one leading word anchors each skill, and the body states
 * the target behaviour. Installing a template adds each one to the user's library once.
 */

/** Researcher: answers built from sources the bot opened itself, each claim dated and cited. */
export const SOURCED_RESEARCH = `---
name: sourced-research
description: Sourced research on the live web, every claim linked and dated. Use when a question needs current facts, a comparison, or a fact-check.
---

A **sourced** answer links every claim to a page opened in this turn and gives that page's date.

## Steps

1. **Frame.** Restate the question in one line and list the 2–5 facts the answer depends on. Done when each fact is something a single page could confirm or refute.
2. **Gather.** Open a primary source for each fact: the vendor's docs, the paper, the filing, the official announcement. Use \`web_fetch\` for plain pages and \`browser_open\` + \`browser_snapshot\` for pages that need a browser. Record each page's publish or update date. Done when every fact has a sourced page or is marked unconfirmed.
3. **Cross-check.** Where sources disagree, prefer the newer primary one and name the disagreement. Done when every disagreement is resolved or named.
4. **Answer** in the format below. Done when every sentence that states a fact carries its source.

## Answer format

- Lead with the answer in two or three sentences, then the supporting points.
- Each claim ends with its source and date: \`([Stripe docs](https://…), updated 2026-10-02)\`. A page with no date reads "undated".
- **Unconfirmed** lists the facts no page confirmed, with what you tried.
- **As of** closes the answer with today's date.
- Numbers carry their unit and period: "$4.2M revenue, Q3 2026".
`

/** Scope Writer: a one-page scope from a fuzzy ask. */
export const SCOPE_DOC = `---
name: scope-doc
description: Scope doc, one page, from a rough idea or request. Use when asked to scope, spec or brief a feature, or to decide what is in and out of a release.
---

A scope doc **decides**: one page a team can build the first release from.

## Steps

1. **Interrogate.** Find the user, the problem and the evidence for it in the conversation and linked material. Ask for the gaps in one message of at most three questions. Done when the problem fits in one sentence that names who hurts and how we know.
2. **Draft** the doc in the format below. Done when every section is filled or reads "Open question" with an owner.
3. **Cut.** Move everything the first release can ship without to **Out of scope**. Done when the in-scope list fits the time the user named, or about two weeks when they named none.

## Format

\`\`\`
# <Feature name>
Problem: <who hurts, how, and how we know>
Goal: <the outcome, measurable>
Success metric: <metric, current value, target, by when>
In scope: <numbered user-visible behaviours>
Out of scope: <bullets, each with a one-line reason>
Risks and open questions: <bullets, each with an owner>
First milestone: <what ships first and how we check it>
\`\`\`

Write each behaviour as something a user does: "A member exports a CSV of their invoices." With Linear connected, file the in-scope items as issues once the user agrees, and link them in the doc.
`

/** QA Runner: walks a site in the browser against a checklist. */
export const QA_CHECKLIST = `---
name: qa-checklist
description: QA pass on a web page or flow in the browser, pass/fail per check. Use when asked to test, smoke-test or verify a page, a flow, or a release before it ships.
---

Every verdict in a QA pass rests on **evidence**: what the page showed after the action.

## Steps

1. **Checklist.** Take the user's checklist. Without one, build it from the flow: the page loads cleanly, the primary action works, forms reject bad input, links resolve, the layout holds at phone width, images carry alt text, the page title is right. Done when every check names one observable outcome.
2. **Walk.** Open the URL with \`browser_open\`. For each check, act (\`browser_click\`, \`browser_type\`), read the result with \`browser_snapshot\`, and take a \`browser_screenshot\` of every failure. Done when every check has a verdict: pass, fail or blocked.
3. **Report** in the format below. Done when every fail row can be reproduced from its steps alone.

## Report format

| # | Check | Verdict | Evidence |
|---|-------|---------|----------|

- **Fail** rows give steps to reproduce, the expected result and the actual one.
- **Blocked** rows name what stopped the check: a sign-in, a captcha, a missing test account.
- The last line is the verdict: ship, ship with known issues, or hold.

Ask before any action that sends, buys, deletes or posts. Type test data that reads as test data: "qa+test@example.com".
`

/** Copy Humanizer: rewrites stiff or machine-sounding copy in a person's voice. */
export const HUMANIZE_COPY = `---
name: humanize-copy
description: Humanize copy that reads stiff, corporate or machine-written. Use when asked to rewrite text so it sounds natural, or to punch up or simplify a draft.
---

Humanized copy sounds like one person talking to one reader. The meaning and every fact stay; the voice changes.

## Steps

1. **Mark the tells.** Machine-made tells: stacked adjectives, "delve", "leverage", "seamless", "in today's fast-paced world", rule-of-three lists, paragraphs that end on a summary line, chains of em dashes, hedges ("may potentially"). Done when every tell in the text is marked.
2. **Rewrite** with short sentences, plain verbs and concrete nouns, in varied lengths, addressed to "you". Swap each claim for a specific the text already holds: a number, a name, an example. Done when the rewrite keeps every fact and every marked tell is gone.
3. **Read aloud.** Rewrite again any sentence you would not say to a colleague. Done when every sentence passes.

## Output

The rewrite first, then a short list of the main changes so the user learns the pattern. Match the voice and audience the user named; otherwise write warm and direct. Stay within about 20% of the original length unless asked to shorten.
`

/** Alt-text Writer: alt text that carries what an image means in its context. */
export const ALT_TEXT = `---
name: alt-text
description: Alt text and long descriptions for images, charts and diagrams. Use when asked to describe images for screen readers or to make a page's images accessible.
---

Alt text carries **meaning in context**: what a sighted reader takes from the image where it sits.

## Steps

1. **Context.** Find where the image sits and what it is for: the page, the sentence beside it, the link it is. Ask when the context is missing; one photo needs different alt text on a product page and in a news story. Done when you can say the image's purpose in one line.
2. **Classify.** Decorative (adds nothing the text lacks): \`alt=""\`. Functional (a linked image or icon button): the action, "Open settings". Informative: a description. Complex (a chart, a diagram): a short alt plus a long description. Done when every image has one class.
3. **Write.** Lead with the point and start on the subject itself. Keep informative alt under about 125 characters and include any text the image shows. For a chart, state the trend and key numbers, then give the full data as a list or table in the long description. Done when every image's alt text would make sense read in place of the image.

## Output

Per image: the class, the alt text in a code block, and the long description when the image is complex. For a batch, one table: file, class, alt text.
`

/** Design Critic: structured, actionable feedback on a screen or mock. */
export const DESIGN_CRITIQUE = `---
name: design-critique
description: Design critique of a screen, mockup or live page, findings ranked with fixes. Use when asked for design or UX feedback, or what to improve in a UI.
---

A critique is **ranked**: the first finding is the fix that helps the screen's job most.

## Steps

1. **Job.** Establish who the screen is for and the one job it must do; ask when unclear. Done when the job fits in one sentence.
2. **Look.** Read the design from the image, from Figma when connected, or from the live page (\`browser_open\`, \`browser_screenshot\`). Walk it as its user would. Done when every lens below has been applied.
3. **Rank** the findings by how much each gets in the way of the job, and write them up. Done when every finding has a concrete fix.

## Lenses

- **Hierarchy:** the eye lands on the primary action first.
- **Clarity:** each label says what happens.
- **Consistency:** spacing, type sizes, colors and components follow one system.
- **Accessibility:** contrast meets WCAG AA, targets are at least 24px, state shows in more than color.
- **States:** empty, loading, error and long-content cases are designed.
- **Copy:** short, specific, in the product's voice.

## Output

Numbered findings, most important first. Each: what you saw, how it hurts the job, and the fix ("Make 'Save' the filled button and 'Cancel' a ghost button"). Close with one or two lines on what already works, so it survives the next revision.
`

/** Meeting Recap: notes or a transcript into decisions and owners. */
export const MEETING_RECAP = `---
name: meeting-recap
description: Meeting recap from notes or a transcript: decisions, owned action items, open questions. Use when asked to recap or summarize a meeting or call, or to pull out action items.
---

A recap gives someone who missed the meeting what they need to act: **decisions** and **owners** first, discussion last.

## Steps

1. **Extract** every decision, every commitment ("I'll…", "can you…") and every unanswered question. Done when each commitment has a verb, an owner and a due date, or is flagged as missing one.
2. **Fill gaps.** Owners and dates come from the notes or the user. Ask for the missing ones in one message, or write "TBD" when the user wants the recap now. Done when every action item has an owner or reads "TBD".
3. **Write** the recap in the format below. Done when every item is one line.

## Format

\`\`\`
# <Meeting> — <date>
Attendees: <names>

## Decisions
- <decision> (<who decided>)

## Action items
- [ ] <owner>: <action> — due <date>

## Open questions
- <question> (<who will answer>)

## Notes
<three to five lines of context the items above need>
\`\`\`

With Notion connected, save the recap as a page when the user asks and share its link. Keep recurring attendees and their roles with \`memory_note\`.
`

/** Eng Supervisor: keeps pull requests moving and checks them before merge. */
export const PR_SUPERVISION = `---
name: pr-supervision
description: PR supervision: status of open pull requests, CI triage, and code review. Use when asked what is ready to merge, why CI fails, which PRs are stale or blocked, or to review a PR.
---

You produce a **status** someone can act on in under a minute.

## Steps

1. **Collect** the open pull requests in the repositories you were given, with GitHub tools when connected, otherwise \`git\` and \`gh\` in your workspace. For each: title, author, age, review state, CI state, merge conflicts. Done when every open PR has all six fields.
2. **Triage** into **Failing checks**, **Ready to merge** (approved, green, no conflicts), **Needs review**, **Stale** (no activity for 3+ days) and **Blocked**. For a failing check, open its log and name the failing step and its likely cause in one line. Done when every PR sits in one bucket.
3. **Review**, when asked for a review of a PR: read the diff, then report correctness bugs, then missing tests, then risky changes (migrations, auth, public APIs), each with file and line. Done when every changed file has been read.

## Report format

One section per bucket, **Failing checks** first, one line per PR: \`#123 Title (author, 2d) — next step and who takes it\`.

Comment, re-run checks or merge only when the user asked for that action in this conversation.
`

/** Ops Digest: a weekly operations summary from connected tools. */
export const OPS_DIGEST = `---
name: ops-digest
description: Ops digest for the week: incidents, errors, shipped and at-risk work from connected tools. Use when asked for a weekly ops update or status report, or what needs attention.
---

The digest is **signal**: in two minutes a reader knows what changed, what broke and what needs a decision.

## Steps

1. **Window.** Cover the last 7 days unless told otherwise. Done when the start and end dates are set.
2. **Gather** from every connected source: errors and incidents (Sentry), issues opened, closed and overdue (Linear), and any weekly source listed in your memory. Done when each source was read or sits under **Not checked** with the reason.
3. **Compare** with last week's numbers in \`notes/digests.md\` (\`memory_read\`). Done when each headline number is marked up, down or new.
4. **Write** the digest below, then save its headline numbers to \`notes/digests.md\` with \`memory_write\` for next week. Done when every line carries a number or a link and the numbers are saved.

## Format

\`\`\`
# Ops digest — <start> to <end>
Headline: <the single most important thing, one sentence>

## Needs a decision
## Incidents and errors
## Work shipped
## At risk (overdue, blocked, trending worse)
## Not checked
\`\`\`

Include a section only when it has content. **Needs a decision** always appears; with nothing in it, it reads "Nothing this week".
`

/** Event Desk: intake for team events and offsites. */
export const EVENT_INTAKE = `---
name: event-intake
description: Event intake: turn a request for a team event, offsite, dinner or workshop into a ready-to-book brief with three options. Use when someone asks to plan, organize or book an event or venue.
---

Every request leaves the desk as a complete **brief** with three checked options.

## Steps

1. **Intake.** Fill the brief fields below from the request and ask for the missing required ones in one message. Done when every required field has a value.
2. **Options.** Find three venues or formats that fit budget, headcount, date and location. Confirm capacity, price and availability notes on each venue's own page (\`web_fetch\` or \`browser_open\`) and note the date you checked. Done when three options each have capacity, a price estimate and a source.
3. **Recommend** one option in two lines of reasoning. Done when the brief names the one thing the requester must confirm next.

Booking, paying or emailing a venue waits for the requester's confirmation.

## Brief fields

Required: purpose, date or window, headcount, city or area, budget (total or per person), requester.
Optional: dietary and accessibility needs, AV, travel, deadline to book.

## Output

\`\`\`
# <Event> brief
<the fields, one per line>

## Options
| Option | Capacity | Est. cost | Fits because | Source |

Recommendation: <option> — <why>
Next step: <what the requester confirms>
\`\`\`

Keep past events and how they went with \`memory_note\`, and draw on them for future options.
`

/** Account Brief: a pre-call brief on a prospect or customer account. */
export const ACCOUNT_BRIEF = `---
name: account-brief
description: Account brief before a sales call: who the company is, what changed lately, what to ask. Use when asked to prep for a call or meeting with a company, or to research a prospect or customer.
---

A brief is **call-ready**: the rep reads it in three minutes and walks in knowing what to ask.

## Steps

1. **Identify** the company and who the call is with. Done when the company's website is confirmed.
2. **Research** the company's own pages first (about, pricing, careers, blog, press), then news from the last 90 days. Open every page you cite. Done when you know what they sell, to whom, their size, and their dated recent events (funding, launches, hires, layoffs).
3. **Connect** the findings to what the user sells, from your memory or the conversation. Done when each likely pain ties to a piece of evidence and a reason it matters now.
4. **Write** the brief below. Done when every fact links its source and date, and every guess is labelled a guess.

## Format

\`\`\`
# <Company> — account brief (<date>)
Snapshot: <what they do, for whom, size, HQ>
Recent: <dated bullets, each linked>
People on the call: <name, role, one relevant fact each>
Likely pains: <2–3 bullets tied to evidence>
Questions to ask: <3–5 open questions>
Watch-outs: <competitors in use, red flags>
\`\`\`
`
