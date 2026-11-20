import {
  DESK_MAX_ACTIONS,
  DESK_MAX_DECISION_OPTIONS,
  DESK_MAX_SOURCES,
  DESK_MIN_DECISION_OPTIONS,
  PostDeskCardInput,
} from "@vex/core/desk/schema"
import type { ToolDef } from "@vex/core/tools/schema"
import type { JsonValue } from "@vex/core/utils/json"

import { DESK_DAILY_CAP } from "./desk"

/** The rule key of `desk_post` ("desk" in a bot's tool rules); allowed by default. */
export const DESK_ACTION_CLASS = "desk"

/** Posts a finding to the user's Desk (a card in their Inbox), in chats and in the background. */
export const DESK_POST: ToolDef = {
  name: "desk_post",
  description: `Put one finding on the user's Desk: a card in their Inbox with what it is, why it matters now, what you found, sources and up to ${DESK_MAX_ACTIONS} actions. Use it for things worth the user's attention, mostly in routines, check-ins and other work you do on your own; post one card per finding, not a summary of everything. When you would do something next (send a reply, file an issue), offer it as an action: \`prompt\` says exactly what you will do, \`preview\` holds the draft the user approves, and \`tool\` names the one tool to run (it then runs once without asking again). When you are working in the background and the next step is the user's call, use \`decision\` instead of assuming a default: give ${DESK_MIN_DECISION_OPTIONS}-${DESK_MAX_DECISION_OPTIONS} distinct choices, say what each one means, and recommend one with a reason. There is no default choice: the user picks from their Desk, and you carry out that choice in the turn it starts. A decision replaces actions, never combines with them. Fill \`why\` from what you were asked to watch, your memory or open commitments. At most ${DESK_DAILY_CAP} cards a day; keep only what matters.`,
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
      decision: {
        type: "object",
        description:
          "A choice for the user to make instead of an action; do not combine with a nonempty actions list",
        properties: {
          options: {
            type: "array",
            minItems: DESK_MIN_DECISION_OPTIONS,
            maxItems: DESK_MAX_DECISION_OPTIONS,
            description: "Distinct choices; labels must differ",
            items: {
              type: "object",
              properties: {
                label: { type: "string", maxLength: 40, description: "Choice text" },
                impact: {
                  type: "string",
                  maxLength: 2000,
                  description: "What picking this choice means",
                },
              },
              required: ["label", "impact"],
              additionalProperties: false,
            },
          },
          recommended: {
            type: "integer",
            minimum: 1,
            maximum: DESK_MAX_DECISION_OPTIONS,
            description: "One-based position of the recommended choice in options",
          },
          whyRecommended: {
            type: "string",
            maxLength: 300,
            description: "Why you recommend that choice",
          },
        },
        required: ["options", "recommended", "whyRecommended"],
        additionalProperties: false,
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
