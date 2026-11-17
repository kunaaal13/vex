import { MAX_PINS, pinTarget } from "@vex/core/chat/pins"
import { PinInput, type PinAuthor, type PinnedMessage } from "@vex/core/chat/schema"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { type ServerMessage } from "@vex/core/protocol/bot-socket"
import { socketError } from "@vex/core/protocol/socket-error"
import { PinMessageInput } from "@vex/core/tools/pin-message"
import { prepareReaction } from "@vex/core/tools/reply-tools"
import { threadMessages } from "@vex/server/chat/history-store"
import { listPins, pinMessage, unpinMessage } from "@vex/server/chat/pin-store"

import type { BotHost } from "../host"
import type { TurnTools } from "../types"

/** Pinned messages across the bot's chats, and the bot's reactions on the user's messages. */

/** Every pin of the bot, newest first. */
export function pinsOf(host: BotHost): PinnedMessage[] {
  return listPins(host.storage)
}

/** Tells every open tab the new pin list. */
function broadcastPins(host: BotHost): void {
  const message: ServerMessage = { type: "pins", pins: listPins(host.storage) }

  host.broadcast(JSON.stringify(message))
}

/** Pins one message; every open tab gets the new list. */
function pin(host: BotHost, seq: number, by: PinAuthor) {
  const result = pinMessage(host.storage, seq, by, Date.now())

  if (result.status === "pinned") broadcastPins(host)

  return result
}

/** The user pins a message from its actions. */
export function pinFromUser(host: BotHost, input: PinInput): PinnedMessage {
  const { seq } = PinInput.parse(input)
  const result = pin(host, seq, "user")

  if (result.status === "missing") throw socketError("not_found", "No such message")

  if (result.status === "full") {
    throw socketError("conflict", `Unpin a message first: a bot keeps at most ${MAX_PINS} pins`)
  }

  return result.pin
}

/** The user unpins a message, from its actions or the pin list. */
export function unpinFromUser(host: BotHost, input: PinInput): void {
  const { seq } = PinInput.parse(input)

  if (unpinMessage(host.storage, seq)) broadcastPins(host)
}

/** `pin_message`: pins the quoted message of this chat, or the user's latest. */
export function pinFromTool(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): ToolCallOutcome {
  const parsed = PinMessageInput.safeParse(call.input)

  if (!parsed.success) {
    return { ok: false, output: `Invalid pin: ${parsed.error.issues[0]?.message ?? ""}` }
  }

  // Only finished messages: the reply still being written has no final text to pin yet.
  const finished = threadMessages(host.storage, turn.threadId).flatMap((message) =>
    message.status === "done"
      ? [{ seq: message.firstSeq, role: message.role, text: message.text }]
      : [],
  )

  const target = pinTarget(finished, parsed.data.quote)

  if (!target) {
    return {
      ok: false,
      output: "No message in this chat contains that quote. Copy a few words exactly.",
    }
  }

  const result = pin(host, target.seq, "bot")

  if (result.status === "missing") return { ok: false, output: "That message is gone." }

  if (result.status === "full") {
    return {
      ok: false,
      output: `The pin list is full (${MAX_PINS}). Tell the user to unpin some in the chat header.`,
    }
  }

  return { ok: true, output: `Pinned: "${result.pin.excerpt}". The user finds it in the header.` }
}

/** `react`: one emoji on the user's latest message in this chat, replacing an earlier one. */
export function reactToUser(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): ToolCallOutcome {
  const prepared = prepareReaction(call.input)

  if ("error" in prepared) return { ok: false, output: prepared.error }

  const [latest] = host.sql<{ first_seq: number }>`
    SELECT first_seq FROM messages WHERE thread_id = ${turn.threadId} AND role = 'user'
    ORDER BY first_seq DESC LIMIT 1`

  if (!latest) return { ok: false, output: "There is no user message here to react to." }

  return {
    ok: true,
    output: `Reacted ${prepared.emoji} to the user's message. If that says it all, end your turn without text.`,
    reaction: { seq: latest.first_seq, emoji: prepared.emoji },
  }
}
