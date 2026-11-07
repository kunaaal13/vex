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
      "Open a URL in this chat's browser tab (a real browser: JavaScript runs, logins in the tab persist for a few minutes). Returns the page text and its controls numbered [n]. Prefer web_fetch for plain pages and APIs.",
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
]

/** Whether a tool name is one of the browser tools. */
export function isBrowserTool(name: string): boolean {
  return BROWSER_TOOLS.some((tool) => tool.name === name)
}
