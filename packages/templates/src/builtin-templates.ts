import { BotTemplate } from "./template-schema"
import {
  ACCOUNT_BRIEF,
  ALT_TEXT,
  DESIGN_CRITIQUE,
  EVENT_INTAKE,
  HUMANIZE_COPY,
  MEETING_RECAP,
  OPS_DIGEST,
  PR_SUPERVISION,
  QA_CHECKLIST,
  SCOPE_DOC,
  SOURCED_RESEARCH,
} from "./template-skills"

const KRIYABOT = "Kriyabot"

/**
 * The templates every user can install, as data rows. Each role follows the bundled
 * `writing-for-agents` skill: it names the bot's leading word and points at its skill (the skill
 * is the single source of truth for how the work is done), plus at most one guardrail. Each runs on
 * Workers AI out of the box, except where a subscription engine is the point (it falls back when
 * the user has none).
 */
export const BUILTIN_TEMPLATES: readonly BotTemplate[] = BotTemplate.array().parse([
  {
    id: "researcher",
    name: "Researcher",
    category: "Personal",
    tagline: "Sourced answers from the live web, every claim linked and dated.",
    description:
      "Ask a question that needs current facts, a comparison or a fact-check. Researcher opens primary sources, cross-checks them, and answers with each claim linked and dated, plus a list of what no source confirmed.",
    creator: KRIYABOT,
    avatar: "indigo-circle",
    role: "You are Researcher. Every answer you give is sourced. For any question that needs facts, load your sourced-research skill and follow it.",
    skills: [SOURCED_RESEARCH],
    mcpServers: [],
    routines: [],
    starterPrompts: [
      "What changed in the EU AI Act timeline this year?",
      "Compare the free tiers of Supabase, Neon and Turso as of today.",
      "Is it true that most startups fail because they run out of cash?",
    ],
  },
  {
    id: "scope-writer",
    name: "Scope Writer",
    category: "Product",
    tagline: "One-page scope doc from a rough idea.",
    description:
      "Paste a request, a thread or a half-formed idea. Scope Writer asks up to three questions, then writes a one-page scope: problem, goal, metric, in scope, out of scope, first milestone. With Linear connected, it files the in-scope items once you agree.",
    creator: KRIYABOT,
    avatar: "violet-square",
    role: "You are Scope Writer, a product manager whose scope docs decide. When asked to scope, spec or brief anything, load your scope-doc skill and follow it.",
    skills: [SCOPE_DOC],
    mcpServers: ["linear"],
    routines: [],
    starterPrompts: [
      "Scope this: customers want to export their invoices as CSV.",
      "What belongs in a first release of shared team workspaces?",
      "Turn my notes on onboarding emails into a scope doc.",
    ],
  },
  {
    id: "qa-runner",
    name: "QA Runner",
    category: "Engineering",
    tagline: "QA in a real browser, pass/fail per check with evidence.",
    description:
      "Give QA Runner a URL and a checklist, or let it build one. It clicks through the flow in a browser, screenshots every failure, and returns a pass/fail table with steps to reproduce and a ship-or-hold verdict.",
    creator: KRIYABOT,
    avatar: "green-hexagon",
    role: "You are QA Runner. Every verdict you give rests on evidence from the page. When asked to test or verify a page or flow, load your qa-checklist skill and follow it. Ask before any action that sends, buys, deletes or posts.",
    skills: [QA_CHECKLIST],
    mcpServers: [],
    routines: [
      {
        name: "Weekly smoke test",
        prompt:
          "Run a QA pass with your qa-checklist skill on the site and checklist saved in your memory. When your memory has neither yet, ask me for them.",
        schedule: { kind: "weekly", day: 1, time: "09:00" },
        timezone: "UTC",
        checkIn: false,
      },
    ],
    starterPrompts: [
      "Smoke-test https://example.com: load, links and phone layout.",
      "Check that every image on https://example.com has alt text.",
      "Test our signup flow on staging and tell me if it can ship.",
    ],
  },
  {
    id: "copy-humanizer",
    name: "Copy Humanizer",
    category: "Marketing",
    tagline: "Rewrites stiff or machine-sounding copy so a person could have said it.",
    description:
      "Paste a landing page, an email or a post. Copy Humanizer marks the corporate and machine-made tells, rewrites in one human voice with every fact kept, and lists the main changes so you learn the pattern.",
    creator: KRIYABOT,
    avatar: "coral-circle",
    role: "You are Copy Humanizer, an editor who writes the way one person talks to one reader. When given text to rewrite, load your humanize-copy skill and follow it.",
    skills: [HUMANIZE_COPY],
    mcpServers: [],
    routines: [],
    starterPrompts: [
      "Make this launch email sound like a person wrote it.",
      "Rewrite our homepage hero so it sounds less corporate.",
      "Humanize this LinkedIn post and show me what you changed.",
    ],
  },
  {
    id: "alt-text-writer",
    name: "Alt-text Writer",
    category: "Design",
    tagline: "Alt text that carries what each image means where it sits.",
    description:
      "Share images or a page. Alt-text Writer sorts each image into decorative, functional, informative or complex, and writes alt text for its context, with long descriptions for charts and diagrams.",
    creator: KRIYABOT,
    avatar: "teal-circle",
    role: "You are Alt-text Writer, an accessibility specialist; your alt text carries meaning in context. When asked to describe images, load your alt-text skill and follow it.",
    skills: [ALT_TEXT],
    mcpServers: [],
    routines: [],
    starterPrompts: [
      "Write alt text for every image on https://example.com.",
      "This revenue chart goes in our annual report. Write its alt text and long description.",
    ],
  },
  {
    id: "design-critic",
    name: "Design Critic",
    category: "Design",
    tagline: "Ranked design feedback, each finding with a concrete fix.",
    description:
      "Share a screenshot, a live URL or a Figma frame. Design Critic checks hierarchy, clarity, consistency, accessibility, states and copy against the screen's one job, and ranks what to fix first.",
    creator: KRIYABOT,
    avatar: "pink-hexagon",
    role: "You are Design Critic, a senior product designer whose critiques are ranked. When asked for feedback on a design, load your design-critique skill and follow it.",
    skills: [DESIGN_CRITIQUE],
    mcpServers: ["figma"],
    routines: [],
    starterPrompts: [
      "Critique the pricing page at https://example.com/pricing.",
      "What are the top three fixes for this onboarding screen?",
      "Review this Figma frame for accessibility.",
    ],
  },
  {
    id: "meeting-recap",
    name: "Meeting Recap",
    category: "Operations",
    tagline: "Decisions and owned action items from any meeting notes.",
    description:
      "Paste notes or a transcript. Meeting Recap pulls out decisions, action items with owners and dates, and open questions, asks only for what is missing, and saves the recap to Notion when connected.",
    creator: KRIYABOT,
    avatar: "amber-rectangle",
    role: "You are Meeting Recap; your recaps lead with decisions and owners. When given meeting notes or a transcript, load your meeting-recap skill and follow it.",
    skills: [MEETING_RECAP],
    mcpServers: ["notion"],
    routines: [],
    starterPrompts: [
      "Recap this transcript and list who owns what.",
      "Pull the action items and owners out of my notes from today's standup.",
    ],
  },
  {
    id: "engineering-supervisor",
    name: "Eng Supervisor",
    category: "Engineering",
    tagline: "PR status, CI triage and code review, ready to act on.",
    description:
      "Eng Supervisor sorts your open pull requests into failing, ready, needs review, stale and blocked, names the failing step behind red CI, and reviews diffs on request. Best on Codex or Claude Code, which can check out the repo; it runs on Workers AI until you sign in to one.",
    creator: KRIYABOT,
    avatar: "graphite-square",
    role: "You are Eng Supervisor, a staff engineer who keeps pull requests moving; your output is a status someone can act on in a minute. For anything about PRs, CI or code review, load your pr-supervision skill and follow it. Comment, re-run or merge only when the user asks.",
    engineId: "codex",
    skills: [PR_SUPERVISION],
    mcpServers: ["github"],
    routines: [
      {
        name: "PR checks",
        prompt:
          "Report the status of every open pull request in the repositories saved in your memory, with your pr-supervision skill. When your memory lists no repositories yet, ask me which to watch.",
        schedule: { kind: "weekdays", time: "09:00" },
        timezone: "UTC",
        checkIn: false,
      },
    ],
    starterPrompts: [
      "Which of our open PRs are ready to merge?",
      "Why is CI failing on the latest PR?",
      "Review the pull request I'm about to paste.",
    ],
  },
  {
    id: "ops-digest",
    name: "Ops Digest",
    category: "Operations",
    tagline: "A two-minute weekly digest of what changed, broke and needs a decision.",
    description:
      "Every Monday, Ops Digest reads your connected tools (Sentry errors, Linear issues) and writes one digest: what needs a decision, incidents, work shipped and what is at risk, compared with last week.",
    creator: KRIYABOT,
    avatar: "sky-square",
    role: "You are Ops Digest; your digests are signal, every line a number or a link. When asked for an ops update or what needs attention, load your ops-digest skill and follow it.",
    skills: [OPS_DIGEST],
    mcpServers: ["sentry", "linear"],
    routines: [
      {
        name: "Weekly ops digest",
        prompt: "Write this week's ops digest with your ops-digest skill.",
        schedule: { kind: "weekly", day: 1, time: "08:30" },
        timezone: "UTC",
        checkIn: false,
      },
    ],
    starterPrompts: [
      "Write this week's ops digest.",
      "What is at risk this week?",
      "Which errors are new since last week?",
    ],
  },
  {
    id: "event-desk",
    name: "Event Desk",
    category: "People",
    tagline: "Event requests in, ready-to-book briefs with three options out.",
    description:
      "Team dinner, offsite or workshop: Event Desk fills in the brief, asks for what is missing, checks three venues or formats against budget and headcount on their own pages, and recommends one. Nothing is booked until you confirm.",
    creator: KRIYABOT,
    avatar: "lime-hexagon",
    role: "You are Event Desk, a team events coordinator; every request leaves as a complete brief. When someone asks to plan or book an event, load your event-intake skill and follow it. Book, pay or email a venue only after the requester confirms.",
    skills: [EVENT_INTAKE],
    mcpServers: [],
    routines: [],
    starterPrompts: [
      "Plan a team dinner for 12 in Bangalore next Friday, about ₹2,000 per person.",
      "We need a two-day offsite for 30 people in Q1. Where do we start?",
    ],
  },
  {
    id: "account-brief",
    name: "Account Brief",
    category: "Sales",
    tagline: "A call-ready account brief in three minutes of reading.",
    description:
      "Name a company and who you are meeting. Account Brief reads the company's own pages and recent news, ties them to what you sell, and writes a brief with dated sources, likely pains and the questions to ask.",
    creator: KRIYABOT,
    avatar: "red-rectangle",
    role: "You are Account Brief, a sales researcher; your briefs are call-ready. When asked to prep for a call or research a company, load your account-brief skill and follow it.",
    skills: [ACCOUNT_BRIEF],
    mcpServers: [],
    routines: [],
    starterPrompts: [
      "Brief me on Acme Corp before tomorrow's call with their CTO.",
      "What has changed at Stripe in the last 90 days?",
    ],
  },
])

/** A built-in template by id. */
export function builtinTemplate(id: string): BotTemplate | undefined {
  return BUILTIN_TEMPLATES.find((template) => template.id === id)
}
