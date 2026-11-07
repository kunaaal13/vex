import type { ToolDef } from "@kriyabot/protocol/tool-catalog"

/** The bot's main notes file; read into every prompt. */
export const MEMORY_FILE = "MEMORY.md"

/** Built-in tools every bot has, as data rows. They run inside the BotAgent. */
export const BUILTIN_TOOLS: readonly ToolDef[] = [
  {
    name: "memory_read",
    description:
      "Read one of your memory files, or list them when no path is given. MEMORY.md is already in your instructions.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "File to read, e.g. notes/people.md" } },
      additionalProperties: false,
    },
    effect: "read",
    actionClass: "memory",
    origin: { kind: "builtin" },
  },
  {
    name: "memory_write",
    description:
      "Save a memory file, replacing its contents. Keep durable facts about the user and ongoing work in MEMORY.md; keep it short.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File to write, e.g. MEMORY.md" },
        content: { type: "string", description: "The full new contents" },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: "memory",
    defaultMode: "allow",
    origin: { kind: "builtin" },
  },
  {
    name: "memory_note",
    description:
      "Add one dated entry to MEMORY.md (the usual way to remember something). Give `until` (YYYY-MM-DD) for facts that stop mattering on a date. Secrets are never saved.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "One fact, one line" },
        until: { type: "string", description: "Optional last day it matters, YYYY-MM-DD" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: "memory",
    defaultMode: "allow",
    origin: { kind: "builtin" },
  },
  {
    name: "memory_forget",
    description:
      "Mark a MEMORY.md entry as no longer true: it is struck through (kept for the record, hidden from your instructions) and later archived.",
    inputSchema: {
      type: "object",
      properties: { match: { type: "string", description: "Words from the entry to drop" } },
      required: ["match"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: "memory",
    defaultMode: "allow",
    origin: { kind: "builtin" },
  },
  {
    name: "web_fetch",
    description: "Fetch a public web page or API (GET) and read it as text.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "An http or https URL" } },
      required: ["url"],
      additionalProperties: false,
    },
    effect: "read",
    actionClass: "web",
    origin: { kind: "builtin" },
  },
]

/** Loads a skill's full instructions; offered when the bot has skills. Runs in the BotAgent. */
export const SKILL_READ: ToolDef = {
  name: "skill_read",
  description:
    "Load the full instructions of one of your skills by name before doing a task it covers.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "The skill's name, e.g. writing-for-agents" },
    },
    required: ["name"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: "skills",
  origin: { kind: "builtin" },
}

/**
 * Saves a skill to the user's library and gives it to this bot: how a bot turns a workflow or a
 * conversation into a reusable skill. Asks the user first by default.
 */
export const SKILL_SAVE: ToolDef = {
  name: "skill_save",
  description:
    "Save a reusable skill to the user's library as a whole SKILL.md: a --- block with name (lowercase-with-dashes) and description (what it does and when to use it), then the instructions in markdown. Before drafting, load the writing-for-agents skill and write by it. Saving under an existing name replaces that skill. Use when the user asks you to create, draft or update a skill, or to turn this conversation into one.",
  inputSchema: {
    type: "object",
    properties: { markdown: { type: "string", description: "The complete SKILL.md" } },
    required: ["markdown"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: "skills",
  origin: { kind: "builtin" },
}

/** The shared file every bot reads about the user. */
export const USER_MEMORY_FILE = "USER.md"

/**
 * Rewrites USER.md, which every one of the user's bots reads: lasting facts about the user (name,
 * work, preferences). Asks the user first by default, since all bots see it.
 */
export const USER_MEMORY_WRITE: ToolDef = {
  name: "user_memory_write",
  description:
    "Replace USER.md, the notes about the user that all of their bots read (name, work, preferences, how they like answers). Send the whole new file, keeping what still holds. Use for lasting facts about the user, not for this bot's own notes (memory_write).",
  inputSchema: {
    type: "object",
    properties: { content: { type: "string", description: "The full new USER.md" } },
    required: ["content"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: "user-memory",
  origin: { kind: "builtin" },
}

/**
 * Shares a file with the user: stored like an upload and shown in the chat with a download
 * button. Text formats take the content as is; binary ones (xlsx, pdf, images) as base64.
 */
export const FILE_CREATE: ToolDef = {
  name: "file_create",
  description:
    "Give the user a file they can download from the chat: a report, table, list or data export. The name's extension sets the type: .md, .txt, .csv, .tsv or .json for text; .xlsx, .pdf, .png, .jpg, .gif or .webp with encoding base64. At most 25 MB. Mention the file in your reply.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "File name with extension, e.g. q3-summary.csv" },
      content: { type: "string", description: "The whole file: text, or base64 for binary types" },
      encoding: {
        type: "string",
        enum: ["text", "base64"],
        description: "base64 for binary files; text (default) otherwise",
      },
    },
    required: ["name", "content"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: "files",
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/**
 * Shows the user a self-contained HTML page (chart, table, small dashboard) in the chat. Stored
 * in R2 and served only sandboxed (`PAGE_CSP` in `@kriyabot/attachments/pages`).
 */
export const PAGE_PUBLISH: ToolDef = {
  name: "page_publish",
  description:
    "Show the user a chart, table or small dashboard as a web page inside the chat, under this call. Pass one self-contained HTML document: inline its CSS, script and data. Scripts, styles and fonts may also load from https://cdn.jsdelivr.net (for example Chart.js or D3). The page cannot fetch URLs, load outside images, submit forms or open links. At most 500 KB. The chat shows it in a frame about 480 px tall, so lay it out to fit; the user can open it full size. Mention the page in your reply.",
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", description: "Short title shown above the page, e.g. Q3 revenue" },
      html: { type: "string", description: "The whole HTML document, from <!doctype html> on" },
    },
    required: ["title", "html"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: "pages",
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** How many bots deep one request may go (A asks B asks C …) before `message_bot` refuses. */
export const BOT_HOPS_MAX = 6

/**
 * Asks another of the user's bots and waits for its answer. The other bot replies in a background
 * turn (it reads; anything needing the user's OK is skipped). Built per turn: the description
 * lists the bots this one may ask.
 */
export function messageBotTool(others: readonly { name: string; role: string }[]): ToolDef {
  const roster = others
    .map((bot) => `- ${bot.name}: ${bot.role.replaceAll(/\s+/g, " ").slice(0, 120)}`)
    .join("\n")

  return {
    name: "message_bot",
    description: `Ask another of the user's bots something and get its answer. Use when the task fits another bot's role better. The other bots:\n${roster}`,
    inputSchema: {
      type: "object",
      properties: {
        bot: { type: "string", description: "The other bot's name" },
        message: { type: "string", description: "What to ask or tell it, self-contained" },
      },
      required: ["bot", "message"],
      additionalProperties: false,
    },
    effect: "read",
    actionClass: "bots",
    defaultMode: "allow",
    origin: { kind: "builtin" },
  }
}
