import type { ToolDef } from "@kriyabot/protocol/tool-catalog"

/** The rule key every browser tool shares ("browser" in a bot's tool rules). */
export const BROWSER_ACTION_CLASS = "browser"

const builtin = { kind: "builtin" } as const

/**
 * A real browser, one tab per chat: open a page, read it, click and type. Each call answers with
 * the page as text plus its controls numbered `[n]`, which click and type take as `ref`.
 */
export const BROWSER_TOOLS: readonly ToolDef[] = [
  {
    name: "browser_open",
    description:
      "Open a URL in this chat's browser tab (a real browser: JavaScript runs, logins in the tab persist for a few minutes; use browser_handoff when a page needs the user to sign in). Returns the page text and its controls numbered [n]. Prefer web_fetch for plain pages and APIs.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "An http or https URL" } },
      required: ["url"],
      additionalProperties: false,
    },
    effect: "read",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
  {
    name: "browser_snapshot",
    description:
      "Read the open tab again: its text (page 2, 3, … for long pages) and its controls numbered [n].",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "integer", minimum: 1, description: "Which part of a long page; 1 first" },
      },
      additionalProperties: false,
    },
    effect: "read",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
  {
    name: "browser_screenshot",
    description:
      "Take a screenshot of the open tab (what is on screen, or the whole page). Returns a Markdown image to put in your reply so the user sees it.",
    inputSchema: {
      type: "object",
      properties: {
        fullPage: {
          type: "boolean",
          description: "The whole scrollable page, not just the screen",
        },
      },
      additionalProperties: false,
    },
    effect: "read",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
  {
    name: "browser_click",
    description:
      "Click control [ref] from the last snapshot of the open tab (a link, button, checkbox, …). Returns the page after the click.",
    inputSchema: {
      type: "object",
      properties: { ref: { type: "integer", minimum: 1, description: "The control's [n]" } },
      required: ["ref"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
  {
    name: "browser_type",
    description:
      "Type text into field [ref] from the last snapshot, replacing what it holds; `submit` presses Enter after. Returns the page after.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "integer", minimum: 1, description: "The field's [n]" },
        text: { type: "string" },
        submit: { type: "boolean", description: "Press Enter after typing" },
      },
      required: ["ref", "text"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
  {
    name: "browser_handoff",
    description:
      "Hand this chat's browser tab to the user so they can do what you cannot: sign in, pass a two-factor check or a CAPTCHA, or confirm something only they should. Opens `url` first when given. Waits until the user says they are done (up to 30 minutes), then returns the page. You never see what they type. Only works while the user is in the chat, not in routines.",
    inputSchema: {
      type: "object",
      properties: {
        instructions: {
          type: "string",
          description:
            "One or two sentences telling the user what to do and why, e.g. 'Sign in to Linear so I can read your open issues.'",
        },
        url: { type: "string", description: "Where to start; omit to use the page already open" },
      },
      required: ["instructions"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
  {
    name: "browser_teach",
    description:
      "Learn a task by watching the user do it once in this chat's browser tab. Opens `url` first when given, hands the tab over, and records the pages they visit, what they click and what they type (passwords and codes hidden). Returns the recording; then write the task down as a skill with skill_save. Only works while the user is in the chat.",
    inputSchema: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description: "The task the user will show, e.g. 'file an expense report in Expensify'",
        },
        url: { type: "string", description: "Where the task starts; omit to use the open page" },
      },
      required: ["task"],
      additionalProperties: false,
    },
    effect: "write",
    actionClass: BROWSER_ACTION_CLASS,
    origin: builtin,
  },
]

/** The tools that hand the tab to the user; their card is the handoff itself, not an approval. */
export const HANDOFF_TOOLS: ReadonlySet<string> = new Set(["browser_handoff", "browser_teach"])

/** Whether a tool name (or a card's action) hands the browser to the user. */
export function isHandoffTool(name: string): boolean {
  return HANDOFF_TOOLS.has(name)
}

/** Whether a tool name is one of the browser tools. */
export function isBrowserTool(name: string): boolean {
  return BROWSER_TOOLS.some((tool) => tool.name === name)
}
