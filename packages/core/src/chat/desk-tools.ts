import { DESK_MAX_ACTIONS, DESK_MAX_SOURCES, PostDeskCardInput } from "@vex/core/protocol/desk"
import type { JsonValue } from "@vex/core/protocol/json"
import type { ToolDef } from "@vex/core/protocol/tool-catalog"

import { DESK_DAILY_CAP } from "./desk"

/** The rule key of `desk_post` ("desk" in a bot's tool rules); allowed by default. */
export const DESK_ACTION_CLASS = "desk"

/** Posts a finding to the user's Desk (a card in their Inbox), in chats and in the background. */
export const DESK_POST: ToolDef = {
  name: "desk_post",
  description: `Put one finding on the user's Desk: a card in their Inbox with what it is, why it matters now, what you found, sources and up to ${DESK_MAX_ACTIONS} actions. Use it for things worth the user's attention, mostly in routines, check-ins and other work you do on your own; post one card per finding, not a summary of everything. When you would do something next (send a reply, file an issue), offer it as an action: \`prompt\` says exactly what you will do, \`preview\` holds the draft the user approves, and \`tool\` names the one tool to run (it then runs once without asking again). Fill \`why\` from what you were asked to watch, your memory or open commitments. At most ${DESK_DAILY_CAP} cards a day; keep only what matters.`,
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", maxLength: 120, description: "One line: what this is" },
      why: {
        type: "string",
        maxLength: 300,
        description: "Why now: the routine, request or commitment this ties to",
      },
      found: { type: "string", maxLength: 600, description: "What you found, short Markdown" },
      sources: {
        type: "array",
        maxItems: DESK_MAX_SOURCES,
        items: {
          type: "object",
          properties: {
            label: { type: "string", maxLength: 80 },
            url: { type: "string", description: "An http(s) URL" },
          },
          required: ["label", "url"],
          additionalProperties: false,
        },
      },
      actions: {
        type: "array",
        maxItems: DESK_MAX_ACTIONS,
        description: "What you offer to do; the first is the main button",
        items: {
          type: "object",
          properties: {
            label: { type: "string", maxLength: 40, description: "Button text, e.g. 'Send reply'" },
            prompt: {
              type: "string",
              maxLength: 2000,
              description: "Exactly what you will do when the user taps it",
            },
            preview: {
              type: "string",
              maxLength: 4000,
              description: "The draft the user approves (email body, issue text)",
            },
            tool: {
              type: "string",
              description: "The one tool this action runs, allowed once without another card",
            },
          },
          required: ["label", "prompt"],
          additionalProperties: false,
        },
      },
    },
    required: ["title", "why", "found"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: DESK_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** A `desk_post` call's arguments, checked; an error names what to fix. */
export function parseDeskPost(input: JsonValue): PostDeskCardInput | { error: string } {
  const parsed = PostDeskCardInput.safeParse(input)

  if (parsed.success) return parsed.data

  const issue = parsed.error.issues[0]
  const where = issue?.path.join(".") || "the card"

  return { error: `Not a valid card: ${where}: ${issue?.message ?? "check the fields"}` }
}
