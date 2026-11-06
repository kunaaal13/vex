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
