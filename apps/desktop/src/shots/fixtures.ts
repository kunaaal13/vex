/**
 * The state every screen is rendered for: one signed-in owner with bots, chats, a room, a project
 * and a filled settings page, so a capture shows a working app rather than its first-run empties.
 *
 * Values are parsed through the app's own schemas, so a fixture that drifts from the wire shapes
 * fails here instead of rendering a broken screen.
 */
import { VECTOR_ORB } from "@vex/core/bots/avatars"
import { Bot } from "@vex/core/bots/schema"
import { BrowserSite } from "@vex/core/browser/schema"
import { ThreadSummary } from "@vex/core/chat/schema"
import { McpServerSummary } from "@vex/core/connectors/mcp/schema"
import { DeskCard } from "@vex/core/desk/schema"
import { MemoryFileSummary } from "@vex/core/memory/schema"
import { NotificationRecord, type NotificationSettings } from "@vex/core/notify/schema"
import { Project, ProjectChat } from "@vex/core/projects/schema"
import { RunnerSummary } from "@vex/core/protocol/runner"
import { Room, RoomState } from "@vex/core/rooms/schema"
import { Routine } from "@vex/core/routines/schema"
import { Skill } from "@vex/core/skills/schema"
import { BUILTIN_TEMPLATES } from "@vex/core/templates/builtin-templates"
import { TemplateListing } from "@vex/core/templates/template-schema"
import { toListing } from "@vex/core/templates/template-snapshot"
import { Webhook } from "@vex/core/triggers/schema"
import type { Person } from "@vex/core/usage/schema"
import { ApiKeySummary } from "@vex/core/vault/key-schema"
import { z } from "zod"

/** The clock every fixture time is measured back from, so a capture reads as "a minute ago". */
const NOW = Date.UTC(2026, 10, 18, 9, 0, 0)

const minutesAgo = (minutes: number) => NOW - minutes * 60_000

/** The signed-in user every screen is rendered for. */
export const SESSION = {
  id: "shot-user",
  email: "kartik@vex.local",
  name: "Kartik",
  role: "owner",
} as const

export const BOTS = Bot.array().parse([
  {
    id: 1,
    name: "Vector",
    role: "Your assistant for the whole workspace: routines, projects and the small things in between.",
    avatar: VECTOR_ORB,
    engineId: "anthropic",
    model: "claude-sonnet-5-5",
    createdAt: minutesAgo(60 * 24 * 90),
    mcpServerIds: ["linear"],
    toolsOff: [],
    skillIds: [1],
    runnerId: null,
    starterPrompts: [],
    kind: "bot",
    pinned: true,
    section: null,
  },
  {
    id: 2,
    name: "Release Bot",
    role: "Cuts releases for the desktop app and writes the changelog from merged pull requests.",
    avatar: { kind: "orb", preset: "listening-2", finish: "stock" },
    engineId: "claude-code",
    model: "default",
    createdAt: minutesAgo(60 * 24 * 40),
    mcpServerIds: [],
    toolsOff: [],
    skillIds: [],
    runnerId: "runner-1",
    runsOnly: true,
    starterPrompts: ["Cut a release from the merge queue.", "Summarise what shipped this week."],
    kind: "bot",
    pinned: false,
    section: null,
  },
  {
    id: 3,
    name: "Research",
    role: "Reads papers, product pages and changelogs, then reports what actually changed.",
    avatar: { kind: "orb", preset: "searching-3", finish: "stock" },
    engineId: "openai",
    model: "gpt-5.5",
    createdAt: minutesAgo(60 * 24 * 12),
    mcpServerIds: ["linear", "sentry"],
    toolsOff: ["sentry/delete_issue"],
    skillIds: [2],
    runnerId: null,
    starterPrompts: [],
    kind: "bot",
    pinned: false,
    section: "Later",
  },
])

export const ROOMS = Room.array().parse([
  { id: 1, name: "Launch room", botIds: [1, 2], createdAt: minutesAgo(60 * 24 * 3) },
])

/** The room's recent log, as its RoomAgent sends it on open. */
export const ROOM_STATE = RoomState.parse({
  messages: [
    {
      id: 1,
      botId: null,
      name: "Kartik",
      text: "We cut 0.4 on Friday. What is still open before the announcement?",
      at: minutesAgo(52),
      failed: false,
      attachments: [],
      views: [],
    },
    {
      id: 2,
      botId: 2,
      name: "Release Bot",
      text: "Two things: the notarisation step needs a fresh certificate, and the changelog is missing the tree view from #74.",
      at: minutesAgo(50),
      failed: false,
      attachments: [],
      views: [],
    },
    {
      id: 3,
      botId: 1,
      name: "Vector",
      text: "I have the certificate renewal queued for tonight. The changelog entry I can write now if you want it in the announcement.",
      at: minutesAgo(48),
      failed: false,
      attachments: [],
      views: [],
    },
    {
      id: 4,
      botId: null,
      name: "Kartik",
      text: "Write it. Keep it to three lines and no adjectives.",
      at: minutesAgo(41),
      failed: false,
      attachments: [],
      views: [],
    },
  ],
  pinned: [2],
  working: null,
})

export const PROJECTS = Project.array().parse([
  {
    id: 1,
    name: "vex",
    runnerId: "runner-1",
    path: "/Users/kartik/code/vex",
    defaultBranch: "main",
    setupCommand: "bun install",
    branchPrefix: "vex/",
    botIds: [1, 2, 3],
    pinned: true,
    archived: false,
    createdAt: minutesAgo(60 * 24 * 60),
  },
  {
    id: 2,
    name: "landing",
    runnerId: "runner-1",
    path: "/Users/kartik/code/landing",
    defaultBranch: "main",
    setupCommand: null,
    branchPrefix: "vex/",
    botIds: [3],
    pinned: false,
    archived: false,
    createdAt: minutesAgo(60 * 24 * 9),
  },
])

export const PROJECT_CHATS = ProjectChat.array().parse([
  {
    botId: 2,
    threadId: 1,
    title: "Cut 0.4 for the mac build",
    lastAt: minutesAgo(6),
    environment: "worktree",
    branch: "vex/cut-0-4",
    running: false,
    waiting: true,
  },
  {
    botId: 1,
    threadId: 2,
    title: "Settings column is on the chat width",
    lastAt: minutesAgo(74),
    environment: "checkout",
    branch: null,
    running: false,
    waiting: false,
  },
  {
    botId: 3,
    threadId: 3,
    title: "Read the ACP changelog for 2.6",
    lastAt: minutesAgo(60 * 20),
    environment: "checkout",
    branch: null,
    running: false,
    waiting: false,
  },
])

/** The chats the sidebar and the bot's own page list for bot 1. */
export const THREADS = ThreadSummary.array().parse([
  {
    id: 2,
    title: "Settings column is on the chat width",
    createdAt: minutesAgo(120),
    lastAt: minutesAgo(74),
    project: {
      projectId: 1,
      environment: "checkout",
      worktreePath: null,
      branch: null,
    },
    runner: { kind: "runner", runnerId: "runner-1" },
    link: null,
  },
  {
    id: 1,
    title: "Cut 0.4 for the mac build",
    createdAt: minutesAgo(60 * 6),
    lastAt: minutesAgo(6),
    project: {
      projectId: 1,
      environment: "worktree",
      worktreePath: "/Users/kartik/code/vex/.vex/worktrees/cut-0-4",
      branch: "vex/cut-0-4",
    },
    runner: null,
    link: {
      kind: "github_pr",
      ref: "kunaaal13/vex#75",
      url: "https://github.com/kunaaal13/vex/pull/75",
      branch: "feat/desktop-shots",
      title: "Capture screens offscreen",
      state: "open",
      ci: "passing",
      review: "commented",
      source: "branch",
      autoFix: false,
      fixAttempts: 0,
      updatedAt: minutesAgo(8),
    },
  },
])

export const INBOX = z
  .array(
    z.object({
      kind: z.enum(["card", "limit", "routine", "working", "unread", "failed"]),
      botId: z.int().positive(),
      threadId: z.int().positive(),
      threadTitle: z.string(),
      text: z.string(),
      at: z.int(),
      pinned: z.boolean(),
      card: z
        .object({
          id: z.string(),
          action: z.string(),
          detail: z.string(),
        })
        .optional(),
      activity: z
        .object({ phase: z.enum(["thinking", "writing", "tool"]), tool: z.string().nullable() })
        .optional(),
    }),
  )
  .parse([
    {
      kind: "card",
      botId: 2,
      threadId: 1,
      threadTitle: "Cut 0.4 for the mac build",
      text: "Wants to push the release branch",
      at: minutesAgo(6),
      pinned: true,
      card: {
        id: "card-1",
        action: "git push origin vex/cut-0-4",
        detail: "Two commits, 14 files, no force push.",
      },
    },
    {
      kind: "working",
      botId: 1,
      threadId: 2,
      threadTitle: "Settings column is on the chat width",
      text: "Measuring the settings column",
      at: minutesAgo(9),
      pinned: false,
      activity: { phase: "tool", tool: "screenshot" },
    },
    {
      kind: "unread",
      botId: 3,
      threadId: 3,
      threadTitle: "Read the ACP changelog for 2.6",
      text: "Three behaviour changes affect the runner handshake.",
      at: minutesAgo(38),
      pinned: false,
    },
    {
      kind: "failed",
      botId: 3,
      threadId: 3,
      threadTitle: "Read the ACP changelog for 2.6",
      text: "The engine stopped before answering: sign-in expired.",
      at: minutesAgo(64),
      pinned: false,
    },
    {
      kind: "routine",
      botId: 1,
      threadId: 2,
      threadTitle: "Settings column is on the chat width",
      text: "Morning check-in ran and had nothing to add.",
      at: minutesAgo(180),
      pinned: false,
    },
  ])

export const RUNNERS = RunnerSummary.array().parse([
  {
    id: "runner-1",
    name: "MacBook Pro",
    engines: ["claude-code", "codex"],
    online: true,
    version: "0.4.2",
    outdated: false,
    capabilities: ["files", "git", "shell"],
    lastSeenAt: minutesAgo(1),
    createdAt: minutesAgo(60 * 24 * 30),
  },
])

export const SKILLS = Skill.array().parse([
  {
    id: 1,
    name: "pr-readiness",
    description: "The gates every pull request passes before it is called ready.",
    body: "Run the checks, read the diff, and capture before and after.",
    source: "github.com/kunaaal13/vex",
    global: true,
    updatedAt: minutesAgo(60 * 24 * 2),
    version: "8c1f0aa",
    digest: "9a2d",
    files: ["references/gates.md"],
  },
  {
    id: 2,
    name: "changelog",
    description: "Write the changelog entry for a release from merged pull requests.",
    body: "Read the merge list, group by theme, three lines at most.",
    source: null,
    global: true,
    updatedAt: minutesAgo(60 * 24 * 6),
    version: null,
    digest: null,
    files: [],
  },
  {
    id: 3,
    name: "notarise",
    description: "Notarise and staple a signed mac build.",
    body: "Sign, upload, wait, staple, verify.",
    source: null,
    global: false,
    updatedAt: minutesAgo(60 * 24 * 11),
    version: null,
    digest: null,
    files: ["scripts/staple.sh"],
  },
])

export const PEOPLE: Person[] = [
  {
    id: "user-shots",
    name: "Kartik",
    email: "kartik@vex.local",
    role: "owner",
    createdAt: minutesAgo(60 * 24 * 120),
    turnsPerMonth: null,
    disabled: false,
    turns: 412,
    inputTokens: 3_180_000,
    outputTokens: 940_000,
  },
  {
    id: "user-maya",
    name: "Maya",
    email: "maya@vex.local",
    role: "admin",
    createdAt: minutesAgo(60 * 24 * 40),
    turnsPerMonth: 900,
    disabled: false,
    turns: 233,
    inputTokens: 1_920_000,
    outputTokens: 510_000,
  },
  {
    id: "user-sam",
    name: "Sam",
    email: "sam@vex.local",
    role: "member",
    createdAt: minutesAgo(60 * 24 * 8),
    turnsPerMonth: 300,
    disabled: true,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
  },
]

export const API_KEYS = ApiKeySummary.array().parse([
  { provider: "anthropic", last4: "4f2a", addedAt: minutesAgo(60 * 24 * 50) },
  { provider: "openai", last4: "91cd", addedAt: minutesAgo(60 * 24 * 22) },
])

export const BROWSER_SITES = BrowserSite.array().parse([
  {
    site: "linear.app",
    savedAt: minutesAgo(60 * 24 * 5),
    refreshedAt: minutesAgo(60 * 12),
    savedByBotId: 1,
    botIds: [1, 3],
  },
  {
    site: "github.com",
    savedAt: minutesAgo(60 * 24 * 14),
    refreshedAt: minutesAgo(60 * 30),
    savedByBotId: 2,
    botIds: [2],
  },
])

export const MCP_SERVERS = McpServerSummary.array().parse([
  {
    id: "linear",
    name: "linear",
    url: "https://mcp.linear.app/sse",
    state: "ready",
    authUrl: null,
    error: null,
    toolCount: 3,
    tools: [
      { name: "list_issues", description: "List issues in a team, newest first." },
      { name: "create_issue", description: "File an issue in a team's backlog." },
      { name: "update_issue", description: "Change an issue's state or assignee." },
    ],
    plugin: false,
  },
  {
    id: "sentry",
    name: "sentry",
    url: "https://mcp.sentry.dev/mcp",
    state: "authenticating",
    authUrl: "https://mcp.sentry.dev/oauth/authorize?state=shot",
    error: null,
    toolCount: 2,
    tools: [
      { name: "search_issues", description: "Search issues by query." },
      { name: "delete_issue", description: "Delete an issue and its events." },
    ],
    plugin: false,
  },
])

export const TEMPLATES = TemplateListing.array().parse(
  BUILTIN_TEMPLATES.slice(0, 4).map((template) =>
    // The listing is fresh, so its skill and server summaries are cleared in place.
    Object.assign(
      toListing(
        template,
        { source: "builtin", mine: false, sourceBotId: null, updatedAt: null },
        new Set(),
      ),
      { skillSummaries: [], servers: [] },
    ),
  ),
)

export const ROUTINES = Routine.array().parse([
  {
    id: 1,
    botId: 1,
    name: "Morning check-in",
    prompt: "Read what happened overnight and report only what needs me.",
    schedule: { kind: "weekdays", time: "08:30" },
    timezone: "Asia/Kolkata",
    paused: false,
    watch: null,
    quietHours: null,
    checkIn: true,
    checkedAt: null,
    threadId: 2,
    nextAt: NOW + 60 * 60 * 1000 * 15,
    lastRunAt: minutesAgo(180),
    stopWhen: null,
    pausedReason: null,
    missed: "skip",
    onLimit: "wait",
    runs: [
      { at: minutesAgo(180), outcome: "quiet", note: null },
      { at: minutesAgo(60 * 26), outcome: "messaged", note: "Two pull requests need review." },
    ],
  },
  {
    id: 2,
    botId: 2,
    name: "Watch the merge queue",
    prompt: "Check the merge queue and tell me when it stalls.",
    schedule: { kind: "minutes", minutes: 30 },
    timezone: "Asia/Kolkata",
    paused: false,
    watch: { command: "gh pr list --state open --json number,mergeStateStatus" },
    quietHours: { start: "22:00", end: "07:00" },
    checkIn: false,
    checkedAt: minutesAgo(28),
    threadId: 1,
    nextAt: NOW + 60 * 1000 * 2,
    lastRunAt: minutesAgo(28),
    stopWhen: null,
    pausedReason: null,
    missed: "run",
    onLimit: "skip",
    runs: [{ at: minutesAgo(28), outcome: "unchanged", note: null }],
  },
  {
    id: 3,
    botId: 3,
    name: "Friday digest",
    prompt: "Summarise the week's research into five bullets.",
    schedule: { kind: "weekly", day: 5, time: "17:00" },
    timezone: "Asia/Kolkata",
    paused: true,
    watch: null,
    quietHours: null,
    checkIn: false,
    checkedAt: null,
    threadId: 3,
    nextAt: null,
    lastRunAt: minutesAgo(60 * 24 * 4),
    stopWhen: null,
    pausedReason: "Finished after four weeks.",
    missed: "skip",
    onLimit: "wait",
    runs: [
      { at: minutesAgo(60 * 24 * 4), outcome: "messaged", note: "Five bullets sent." },
      { at: minutesAgo(60 * 24 * 11), outcome: "failed", note: "Engine sign-in expired." },
    ],
  },
])

export const MEMORY_FILES = MemoryFileSummary.array().parse([
  { path: "MEMORY.md", size: 1840, updatedAt: minutesAgo(60 * 26), rev: 7 },
  { path: "notes/releases.md", size: 620, updatedAt: minutesAgo(60 * 24 * 6), rev: 2 },
])

export const WEBHOOKS = Webhook.array().parse([
  {
    id: 1,
    name: "GitHub pull requests",
    instruction: "When a pull request opens, read the diff and post a review to the chat.",
    threadId: 1,
    createdAt: minutesAgo(60 * 24 * 20),
    lastAt: minutesAgo(95),
    signed: true,
    preset: "github",
    filters: {
      events: ["pull_request.opened"],
      match: [{ pointer: "/repository/full_name", equals: "kunaaal13/vex" }],
    },
    deliveries: [
      { id: 3, at: minutesAgo(95), outcome: "accepted", reason: "pull_request.opened #75" },
      { id: 2, at: minutesAgo(60 * 30), outcome: "ignored", reason: "event not in the list" },
      { id: 1, at: minutesAgo(60 * 40), outcome: "bad_signature", reason: "signature mismatch" },
    ],
  },
])

/** USER.md as the memory pages edit it. */
export const USER_MEMORY = {
  body: [
    "# About me",
    "",
    "I build Vex. I care about the desktop app feeling like one product, and I read screenshots",
    "rather than diffs.",
    "",
    "## Standing preferences",
    "",
    "- Times are Asia/Kolkata.",
    "- No visible windows on this machine unless I ask.",
  ].join("\n"),
  updatedAt: minutesAgo(60 * 24 * 3),
}

export const NOTIFICATION_SETTINGS: NotificationSettings = {
  timezone: "Asia/Kolkata",
  quietHours: { start: "22:30", end: "07:30" },
}

export const NOTIFICATION_HISTORY = NotificationRecord.array().parse([
  {
    id: "note-1",
    title: "Release Bot wants to push vex/cut-0-4",
    kind: "approval",
    at: minutesAgo(6),
    decision: "queued",
    sent: 2,
    pending: 0,
    failed: 0,
    suppressed: 0,
  },
  {
    id: "note-2",
    title: "Research finished: ACP 2.6 changelog",
    kind: "turn",
    at: minutesAgo(38),
    decision: "quiet",
    sent: 0,
    pending: 1,
    failed: 0,
    suppressed: 1,
  },
])

export const DESK_CARDS = DeskCard.array().parse([
  {
    id: "desk-1",
    botId: 2,
    threadId: 1,
    turnId: 2,
    title: "0.4 is ready to notarise",
    why: "The build passed and the only thing left is the certificate.",
    found: "The notarisation certificate expires in nine days. The build is signed.",
    sources: [{ label: "Build log", url: "https://github.com/kunaaal13/vex/actions" }],
    actions: [
      {
        id: "notarise",
        label: "Notarise",
        prompt: "Notarise 0.4 and staple the ticket.",
        tool: "shell",
      },
    ],
    status: "open",
    snoozeUntil: null,
    createdAt: minutesAgo(20),
    actedActionId: null,
    actedTurnId: null,
  },
])

/** What the engine settings page reads for a CLI plan. */
export const PLAN_USAGE = [
  {
    engineId: "claude-code",
    status: "ok",
    plan: "max",
    windows: [{ label: "5 hour", usedPercent: 34, resetsAt: NOW + 60 * 60 * 1000 * 3 }],
    lines: [{ label: "Weekly", value: "61% left" }],
    checkedAt: NOW,
  },
]

/** The chat a `/bots/1?thread=1` capture opens, as its BotAgent replays it. */
export const CHAT_EVENTS = [
  {
    seq: 1,
    threadId: 1,
    turnId: 1,
    at: minutesAgo(60 * 6),
    event: {
      type: "user_msg",
      text: "Cut 0.4 for the mac build and write the changelog entry.",
      clientId: "shot-1",
    },
  },
  {
    seq: 2,
    threadId: 1,
    turnId: 1,
    at: minutesAgo(60 * 6 - 1),
    event: { type: "text", delta: "Starting with the version bump, then the changelog." },
  },
  {
    seq: 3,
    threadId: 1,
    turnId: 1,
    at: minutesAgo(60 * 6 - 2),
    event: {
      type: "tool_start",
      callId: "call-1",
      name: "read_file",
      input: { path: "apps/desktop/package.json" },
      kind: "read",
    },
  },
  {
    seq: 4,
    threadId: 1,
    turnId: 1,
    at: minutesAgo(60 * 6 - 2),
    event: { type: "tool_end", callId: "call-1", output: "0.3.4", ok: true },
  },
  {
    seq: 5,
    threadId: 1,
    turnId: 1,
    at: minutesAgo(60 * 6 - 3),
    event: {
      type: "text",
      delta: "Version is 0.3.4. I bumped it to 0.4.0 and wrote three lines for the changelog.",
    },
  },
  {
    seq: 6,
    threadId: 1,
    turnId: 1,
    at: minutesAgo(60 * 6 - 3),
    event: { type: "usage", inputTokens: 12_400, outputTokens: 610 },
  },
  { seq: 7, threadId: 1, turnId: 1, at: minutesAgo(60 * 6 - 3), event: { type: "done" } },
  {
    seq: 8,
    threadId: 1,
    turnId: 2,
    at: minutesAgo(12),
    event: {
      type: "user_msg",
      text: "Push the branch and open the release draft.",
      clientId: "shot-2",
    },
  },
  {
    seq: 9,
    threadId: 1,
    turnId: 2,
    at: minutesAgo(11),
    event: {
      type: "tool_start",
      callId: "call-2",
      name: "git_push",
      input: { remote: "origin", branch: "vex/cut-0-4" },
      kind: "execute",
    },
  },
  {
    seq: 10,
    threadId: 1,
    turnId: 2,
    at: minutesAgo(11),
    event: { type: "tool_end", callId: "call-2", output: "Everything up to date.", ok: true },
  },
  {
    seq: 11,
    threadId: 1,
    turnId: 2,
    at: minutesAgo(10),
    event: { type: "text", delta: "Pushed. The draft release is waiting on your approval to tag." },
  },
  { seq: 12, threadId: 1, turnId: 2, at: minutesAgo(10), event: { type: "done" } },
]
