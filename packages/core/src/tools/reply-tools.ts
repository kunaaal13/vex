import type { JsonValue } from "@vex/core/protocol/json"
import {
  MAX_LIST_ROWS,
  MAX_QUICK_REPLIES,
  MAX_QUICK_REPLY,
  MAX_SHOW_ACTIONS,
  MAX_SHOW_BLOCKS,
  QuickReplies,
  Reaction,
  ShowBlocks,
  SkillSuggestion,
} from "@vex/core/protocol/reply-blocks"
import type { ToolDef } from "@vex/core/protocol/tool-catalog"
import { hasKey } from "@vex/core/shared/guards"
import type { z } from "zod"

/**
 * Draws structured blocks under the call: headline numbers, a list with verdict tags, a callout
 * and buttons that send their text as the user's message. Lighter than `render_html`. The blocks
 * ride on the call's `tool_end` (`blocks`).
 */
export const SHOW: ToolDef = {
  name: "show",
  description: [
    `Show the user up to ${MAX_SHOW_BLOCKS} compact blocks in the chat, under this call: a lighter, faster choice than render_html for results with a few key numbers, a short ranked or checked list, a warning, or next steps.`,
    "Block types: stats (2 to 4 headline numbers, each with a label and an optional change such as +12%); list (rows with a label and optional value, detail line, http(s) link and verdict tag whose tone is good, warn, bad or neutral); callout (one short markdown note, tone warn, good or info); actions (1 to 3 buttons; tapping one sends its label as the user's message, so word it as the user would, e.g. Draft the reply).",
    "Keep your reply to what the blocks do not already show; do not repeat their numbers in text.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      blocks: {
        type: "array",
        minItems: 1,
        maxItems: MAX_SHOW_BLOCKS,
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["stats", "list", "callout", "actions"] },
            title: { type: "string", description: "stats and list: an optional short heading" },
            stats: {
              type: "array",
              minItems: 2,
              maxItems: 4,
              description: "stats only",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  value: { type: "string", description: "The figure, e.g. 1,284 or $3.2k" },
                  delta: { type: "string", description: "Optional change, e.g. +12% or -3" },
                },
                required: ["label", "value"],
                additionalProperties: false,
              },
            },
            rows: {
              type: "array",
              minItems: 1,
              maxItems: MAX_LIST_ROWS,
              description: "list only",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  value: { type: "string" },
                  detail: { type: "string", description: "One short line under the label" },
                  url: { type: "string", description: "An http or https link" },
                  verdict: {
                    type: "object",
                    properties: {
                      text: { type: "string", description: "A word or two, e.g. Passing" },
                      tone: { type: "string", enum: ["good", "warn", "bad", "neutral"] },
                    },
                    required: ["text"],
                    additionalProperties: false,
                  },
                },
                required: ["label"],
                additionalProperties: false,
              },
            },
            tone: {
              type: "string",
              enum: ["warn", "good", "info"],
              description: "callout only",
            },
            text: { type: "string", description: "callout only: short markdown" },
            actions: {
              type: "array",
              minItems: 1,
              maxItems: MAX_SHOW_ACTIONS,
              description: "actions only",
              items: {
                type: "object",
                properties: {
                  label: {
                    type: "string",
                    description: `At most ${MAX_QUICK_REPLY} characters; sent as the user's message`,
                  },
                },
                required: ["label"],
                additionalProperties: false,
              },
            },
          },
          required: ["type"],
          additionalProperties: false,
        },
      },
    },
    required: ["blocks"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: "blocks",
  origin: { kind: "builtin" },
}

/**
 * Offers 1–3 replies the user can tap to send. They show under the reply only while its turn is
 * the latest and finished cleanly; they ride on the call's `tool_end` (`replies`).
 */
export const SUGGEST_REPLIES: ToolDef = {
  name: "suggest_replies",
  description: `Offer the user 1 to ${MAX_QUICK_REPLIES} short replies (at most ${MAX_QUICK_REPLY} characters each) they can tap to send as their next message, written as the user would say them (e.g. Yes, book it). They appear under your reply once it is finished. Use when a few obvious answers or next steps exist; skip it otherwise. Call at most once per reply.`,
  inputSchema: {
    type: "object",
    properties: {
      replies: {
        type: "array",
        minItems: 1,
        maxItems: MAX_QUICK_REPLIES,
        items: { type: "string", maxLength: MAX_QUICK_REPLY },
      },
    },
    required: ["replies"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: "quick-replies",
  origin: { kind: "builtin" },
}

/**
 * Suggests keeping the run that just finished as a skill. Saves nothing: the turn's footer offers
 * "Save as skill", which asks the bot to write it up with `skill_save` (which asks first).
 */
export const SKILL_SUGGEST: ToolDef = {
  name: "skill_suggest",
  description:
    "Suggest saving what you just did as a reusable skill. It saves nothing: the user sees a Save as skill button under this reply, and pressing it asks you to write the skill with skill_save. Call it only after a multi-step run (several tool calls, decisions along the way) that the user is likely to ask for again, at the end of your reply. Be sparing: never for a one-off or a simple lookup, never for a workflow one of your skills already covers, and never twice for the same workflow, even if the user did not save it.",
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "Proposed skill name, lowercase-with-dashes, e.g. weekly-sales-report",
      },
      reason: {
        type: "string",
        description: "One line on why it is worth keeping, shown to the user",
      },
    },
    required: ["name", "reason"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: "skills",
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/**
 * Puts one emoji on the user's latest message, in place of a reply or with one. The reaction rides
 * on the call's `tool_end` (`reaction`) with the message's seq; a newer one replaces it.
 */
export const REACT: ToolDef = {
  name: "react",
  description:
    "Put one emoji reaction on the user's latest message, e.g. 👍 for a plain thanks or ok. When the message needs no words back, react and write nothing else; otherwise react as well as replying, or just reply. React at most once per message.",
  inputSchema: {
    type: "object",
    properties: {
      emoji: { type: "string", description: "Exactly one emoji" },
    },
    required: ["emoji"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: "reactions",
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** `react`'s input parsed into its one emoji, or the problem for the model. */
export function prepareReaction(input: JsonValue): { emoji: string } | { error: string } {
  const emoji = Reaction.shape.emoji.safeParse(hasKey(input, "emoji") ? input.emoji : undefined)

  return emoji.success ? { emoji: emoji.data } : { error: firstIssue(emoji.error, "reaction") }
}

/** What "Save as skill" asks the bot, as the user's message, for a suggestion named `name`. */
export function saveAsSkillPrompt(name: string): string {
  return [
    `Save what you just did as the skill ${name} with skill_save, so you can repeat it.`,
    "Write the steps in order, the decisions you made and why, what the result should look like, and where to ask me first.",
    "Turn names, dates and values that change each time into inputs. Leave out anything secret.",
  ].join(" ")
}

/** The first problem zod found, as one line the model can act on. */
function firstIssue(error: z.ZodError, what: string): string {
  const issue = error.issues[0]

  if (!issue) return `Not valid ${what}.`

  const path = issue.path.join(".")

  return path
    ? `Not valid ${what}: ${path}: ${issue.message}`
    : `Not valid ${what}: ${issue.message}`
}

/** `show`'s input parsed into blocks, or the first problem for the model. */
export function prepareShow(input: JsonValue): { blocks: ShowBlocks } | { error: string } {
  const blocks = ShowBlocks.safeParse(hasKey(input, "blocks") ? input.blocks : undefined)

  return blocks.success ? { blocks: blocks.data } : { error: firstIssue(blocks.error, "blocks") }
}

/** `suggest_replies`' input parsed into replies, or the first problem for the model. */
export function prepareReplies(input: JsonValue): { replies: QuickReplies } | { error: string } {
  const replies = QuickReplies.safeParse(hasKey(input, "replies") ? input.replies : undefined)

  return replies.success
    ? { replies: replies.data }
    : { error: firstIssue(replies.error, "replies") }
}

/** `skill_suggest`'s input parsed, or the first problem for the model. */
export function prepareSkillSuggestion(
  input: JsonValue,
): { skill: SkillSuggestion } | { error: string } {
  const skill = SkillSuggestion.safeParse(input)

  return skill.success ? { skill: skill.data } : { error: firstIssue(skill.error, "suggestion") }
}
