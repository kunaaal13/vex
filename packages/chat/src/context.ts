import type { TurnInput, TurnMessage } from "@kriyabot/protocol/turn-input"

import type { ChatMessage } from "./messages"

/** The bot fields a prompt needs. */
export interface BotPersona {
  name: string
  role: string
}

/** How many prior messages a turn sees. */
export const CONTEXT_MESSAGES = 40

/**
 * The engine input for the turn that answers the thread's last user message. Failed and
 * still-streaming replies are left out.
 */
export function buildContext(
  bot: BotPersona,
  history: readonly ChatMessage[],
  now: Date,
  limit: number = CONTEXT_MESSAGES,
  /** The bot's MEMORY.md, if it wrote one. */
  memory: string | null = null,
): TurnInput | null {
  const messages: TurnMessage[] = history
    .filter((message) => message.status === "done")
    .slice(-limit)
    .map((message) => ({ role: message.role, content: message.text }))

  if (messages.at(-1)?.role !== "user") return null

  const system = [
    `You are ${bot.name}.`,
    bot.role,
    `Today is ${now.toISOString().slice(0, 10)}.`,
    memory
      ? `Your memory (MEMORY.md; update it with memory_write when you learn something lasting):\n${memory}`
      : "You have a memory: save lasting facts with memory_write to MEMORY.md.",
  ].join("\n")

  return { system, messages }
}

/**
 * The conversation so far as plain text, for a CLI agent that lost its own session (its container
 * restarted). Only finished messages, oldest first, excluding the message being answered.
 */
export function transcriptForCli(
  history: readonly ChatMessage[],
  limit: number = CONTEXT_MESSAGES,
): string {
  const done = history.filter((message) => message.status === "done")
  const earlier = done.at(-1)?.role === "user" ? done.slice(0, -1) : done

  return earlier
    .slice(-limit)
    .map((message) => `${message.role === "user" ? "User" : "You"}: ${message.text}`)
    .join("\n\n")
}
