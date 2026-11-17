import { isUndefined } from "@vex/core/shared/guards"
import { z } from "zod"

/** The most blocks one `show` call draws. */
export const MAX_SHOW_BLOCKS = 6

/** The most buttons in an `actions` block. */
export const MAX_SHOW_ACTIONS = 3

/** The most rows in a `list` block. */
export const MAX_LIST_ROWS = 20

/** The longest quick reply (`suggest_replies`), in characters. */
export const MAX_QUICK_REPLY = 40

/** The most quick replies under one reply. */
export const MAX_QUICK_REPLIES = 3

const Label = z.string().trim().min(1).max(80)

/** How a list row's verdict tag reads: good, a warning, bad or plain. */
export const VerdictTone = z.enum(["good", "warn", "bad", "neutral"])

export type VerdictTone = z.infer<typeof VerdictTone>

/** How a callout reads: a warning, good news or plain information. */
export const CalloutTone = z.enum(["warn", "good", "info"])

export type CalloutTone = z.infer<typeof CalloutTone>

/** One headline number: what it counts, the figure, and its change ("+12%"), if any. */
export const ShowStat = z.object({
  label: Label,
  value: z.string().trim().min(1).max(24),
  delta: z.string().trim().min(1).max(16).optional(),
})

export type ShowStat = z.infer<typeof ShowStat>

/** One list row: a label and value, a detail line, a link and a verdict tag, each optional but the label. */
export const ShowListRow = z.object({
  label: Label,
  value: z.string().trim().min(1).max(40).optional(),
  detail: z.string().trim().min(1).max(200).optional(),
  url: z.url({ protocol: /^https?$/ }).optional(),
  verdict: z
    .object({ text: z.string().trim().min(1).max(24), tone: VerdictTone.default("neutral") })
    .optional(),
})

export type ShowListRow = z.infer<typeof ShowListRow>

/**
 * One block a bot draws with `show`: 2–4 headline numbers, a list of rows, a short callout in
 * markdown, or 1–3 buttons whose text is sent as the user's message when tapped.
 */
export const ShowBlock = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stats"),
    title: Label.optional(),
    stats: z.array(ShowStat).min(2).max(4),
  }),
  z.object({
    type: z.literal("list"),
    title: Label.optional(),
    rows: z.array(ShowListRow).min(1).max(MAX_LIST_ROWS),
  }),
  z.object({
    type: z.literal("callout"),
    tone: CalloutTone.default("info"),
    text: z.string().trim().min(1).max(600),
  }),
  z.object({
    type: z.literal("actions"),
    actions: z
      .array(z.object({ label: z.string().trim().min(1).max(MAX_QUICK_REPLY) }))
      .min(1)
      .max(MAX_SHOW_ACTIONS),
  }),
])

export type ShowBlock = z.infer<typeof ShowBlock>

/** What `show` takes, and what rides on its `tool_end` (`blocks`). */
export const ShowBlocks = z.array(ShowBlock).min(1).max(MAX_SHOW_BLOCKS)

export type ShowBlocks = z.infer<typeof ShowBlocks>

/** What `suggest_replies` takes: 1–3 short, distinct replies the user can tap to send. */
export const QuickReplies = z
  .array(z.string().trim().min(1).max(MAX_QUICK_REPLY))
  .min(1)
  .max(MAX_QUICK_REPLIES)
  .refine((replies) => new Set(replies).size === replies.length, "Replies must differ")

export type QuickReplies = z.infer<typeof QuickReplies>

/**
 * What `skill_suggest` records: a proposed skill name (lowercase-with-dashes) and one line on why
 * the run is worth keeping. The turn's footer offers "Save as skill" with it.
 */
export const SkillSuggestion = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase words joined by dashes"),
  reason: z.string().trim().min(1).max(200),
})

export type SkillSuggestion = z.infer<typeof SkillSuggestion>

/** A grapheme that reads as an emoji: a pictograph, a flag or a keycap. */
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]️?⃣)/u

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** Whether `text` is exactly one emoji (skin tones, joined sequences and flags count as one). Pure. */
export function isSingleEmoji(text: string): boolean {
  const [first, second] = graphemes.segment(text)

  return !isUndefined(first) && isUndefined(second) && EMOJI.test(first.segment)
}

/**
 * What `react` records on its `tool_end`: one emoji on a user message, named by the message's
 * `seq` (its first event). The chat shows it as a badge on that message.
 */
export const Reaction = z.object({
  seq: z.int().positive(),
  emoji: z.string().trim().min(1).max(32).refine(isSingleEmoji, "Use exactly one emoji"),
})

export type Reaction = z.infer<typeof Reaction>
