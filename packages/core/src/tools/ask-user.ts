import { type CardDecision, MAX_REPLY_LENGTH } from "@vex/core/chat/events"
import type { ToolDef } from "@vex/core/tools/schema"
import { z } from "zod"

/** The rule key of `ask_user` ("questions" in a bot's tool rules). */
export const QUESTIONS_ACTION_CLASS = "questions"

/** One choice on a question card: a short label and an optional line of evidence. */
export const QuestionOption = z.object({
  label: z.string().trim().min(1).max(80),
  detail: z.string().trim().max(140).optional(),
})

export type QuestionOption = z.infer<typeof QuestionOption>

/** What `ask_user` takes: the question, 1–6 choices, and whether the user may type their own. */
export const AskUserInput = z.object({
  question: z.string().trim().min(1).max(500),
  options: z.array(QuestionOption).min(1).max(6),
  allowOther: z.boolean().default(true),
})

export type AskUserInput = z.infer<typeof AskUserInput>

/**
 * Asks the user one question on a card with buttons and waits for the answer. The card is the
 * user's own act, so it never needs an approval; background turns cannot use it.
 */
export const ASK_USER: ToolDef = {
  name: "ask_user",
  description:
    "Ask the user one question when you cannot go on without their decision, and wait for the answer. Give 2–4 options for a decision (each a short label, ≤80 characters, with an optional one-line detail as evidence), up to 6 for picking among findings, or 1 to offer a next step. The user may also type their own answer unless allowOther is false. Ask only what you cannot find out yourself; do not use it for small confirmations or in place of finishing the task.",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: "The question, one or two sentences" },
      options: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "The choice, at most 80 characters" },
            detail: {
              type: "string",
              description: "One line of evidence or consequence, at most 140 characters",
            },
          },
          required: ["label"],
          additionalProperties: false,
        },
      },
      allowOther: {
        type: "boolean",
        description: "Let the user type an answer of their own (default true)",
      },
    },
    required: ["question", "options"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: QUESTIONS_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/**
 * What the model reads when nobody answered (the card expired, or the turn was stopped while it
 * waited): the turn ends here, since going on would act on an answer the user never gave.
 */
export const ASK_USER_UNANSWERED =
  "Nobody answered the question. Do not guess an answer and do not carry on with the task: end your turn now with one short line saying you will continue once they answer."

/** What the model reads after the card settles. Pure. */
export function askUserOutput(decision: CardDecision, reply: string | undefined): string {
  if (decision === "expired") return ASK_USER_UNANSWERED

  if (decision === "deny" || !reply) {
    return "The user chose not to answer. Do not ask again this turn; carry on without it or say what you need."
  }

  return `The user answered: ${JSON.stringify(reply)}`
}

/** An open card, as far as answering it from the chat composer goes. */
export interface OpenCard {
  id: string
  thread_id: number
  turn_id: number
  action: string
  opened_seq: number
}

/** A chat message that answers a question card: which card, its turn, and the reply it gives. */
export interface ComposerAnswer {
  cardId: string
  turnId: number
  reply: string
}

/**
 * Whether a chat message answers a waiting question instead of queuing: the oldest open
 * `ask_user` card in that chat takes the message's text as its answer. Approval cards are left
 * alone, so a message while only they wait still queues; so does one with files, an empty one
 * or one longer than an answer may be. Pure.
 */
export function composerAnswer(message: {
  cards: readonly OpenCard[]
  threadId: number
  text: string
  files: number
}): ComposerAnswer | null {
  const reply = message.text.trim()

  if (message.files > 0 || reply === "" || reply.length > MAX_REPLY_LENGTH) return null

  const [card] = message.cards
    .filter((open) => open.thread_id === message.threadId && open.action === ASK_USER.name)
    .toSorted((a, b) => a.opened_seq - b.opened_seq)

  return card ? { cardId: card.id, turnId: card.turn_id, reply } : null
}

/** What the model reads when it asks in a background turn, where nobody can answer. */
export const ASK_USER_BACKGROUND =
  "Nobody is in this chat to answer. For a choice you can explain, post it using the decision field of desk_post and end this turn. Otherwise, put your question in your reply."
