import type { AttachmentRef } from "@vex/core/attachments/schema"
import type { EventRecord } from "@vex/core/chat/events"
import type { MessageOrigin } from "@vex/core/chat/provenance"
import type { MessageSpeaker } from "@vex/core/chat/second-opinion-schema"
import { isUndefined } from "@vex/core/utils/guards"

export type MessageStatus = "streaming" | "done" | "error"

/** Maximum number of previews sent in one conversation rail request. */
export const TRAIL_PAGE_SIZE = 500

/** A chat bubble: the projection of a run of log events. `firstSeq` is its identity on every side. */
export interface ChatMessage {
  threadId: number
  turnId: number
  role: "user" | "assistant"
  text: string
  status: MessageStatus
  firstSeq: number
  lastSeq: number
  /** Files on a user message, by reference (`/api/attachments/<id>` serves each to its owner). */
  attachments?: AttachmentRef[]
  /** On a user-side message someone else said: a second opinion's guest or its conclusions. */
  speaker?: MessageSpeaker
  /** On a user message: who put it there (`user_msg.origin`); absent on older messages. */
  origin?: MessageOrigin
}

/** What one event does to the message projection. The server applies it to SQL, the client to memory. */
export type MessageChange =
  | {
      kind: "open"
      message: ChatMessage
      /** A message steered into a running turn ends the reply streaming before it (its `firstSeq`). */
      closes?: number
    }
  | { kind: "append"; firstSeq: number; delta: string; seq: number }
  | {
      kind: "close"
      firstSeq: number
      status: "done" | "error"
      seq: number
      /** Text added as it closes: a failure's message after what the reply already said. */
      delta?: string
    }
  | { kind: "none" }

/**
 * The single projection rule. `open` is the assistant message still streaming in this event's
 * turn, if any.
 */
export function messageChangeFor(
  record: EventRecord,
  open: ChatMessage | undefined,
): MessageChange {
  const { event, seq, threadId, turnId } = record

  const opened = (
    role: ChatMessage["role"],
    text: string,
    status: MessageStatus,
  ): MessageChange => ({
    kind: "open",
    message: { threadId, turnId, role, text, status, firstSeq: seq, lastSeq: seq },
  })

  switch (event.type) {
    case "user_msg": {
      const change = opened("user", event.text, "done")
      const attachments = event.attachments ?? []

      if (change.kind !== "open") return change

      const message: ChatMessage = { ...change.message }

      if (attachments.length > 0) message.attachments = attachments

      if (event.speaker) message.speaker = event.speaker

      if (event.origin) message.origin = event.origin

      const opening: Extract<MessageChange, { kind: "open" }> = { kind: "open", message }

      if (open) opening.closes = open.firstSeq

      return opening
    }

    case "text": {
      return open
        ? { kind: "append", firstSeq: open.firstSeq, delta: event.delta, seq }
        : opened("assistant", event.delta, "streaming")
    }

    case "tool_start":
    case "engine_switch": {
      // Text after a tool call (or a switch to a fallback engine) starts a new bubble, so the
      // chip or divider sits between the two.
      return open
        ? { kind: "close", firstSeq: open.firstSeq, status: "done", seq }
        : { kind: "none" }
    }

    case "done": {
      return open
        ? { kind: "close", firstSeq: open.firstSeq, status: "done", seq }
        : { kind: "none" }
    }

    case "error": {
      // A reply cut short keeps what it said; the failure follows as its last paragraphs.
      return open
        ? {
            kind: "close",
            firstSeq: open.firstSeq,
            status: "error",
            seq,
            delta: `\n\n${event.message}`,
          }
        : opened("assistant", event.message, "error")
    }

    default: {
      return { kind: "none" }
    }
  }
}

/** The assistant message still streaming in `turnId`, if any. */
export function openMessageIn(
  messages: readonly ChatMessage[],
  turnId: number,
): ChatMessage | undefined {
  return messages.findLast(
    (message) =>
      message.turnId === turnId && message.role === "assistant" && message.status === "streaming",
  )
}

/**
 * Applies one change to an in-memory projection. Returns a new array when something changed and
 * `messages` itself otherwise; untouched messages keep their identity, so their rows skip renders.
 */
export function applyMessageChange(
  messages: readonly ChatMessage[],
  change: MessageChange,
): readonly ChatMessage[] {
  if (change.kind === "none") return messages

  if (change.kind === "open") {
    const ended = isUndefined(change.closes)
      ? -1
      : messages.findLastIndex((message) => message.firstSeq === change.closes)

    const before = messages[ended]
    const kept = before ? messages.with(ended, { ...before, status: "done" }) : messages

    return [...kept, change.message]
  }

  // The changed message is the streaming one, at or near the end.
  const index = messages.findLastIndex((message) => message.firstSeq === change.firstSeq)
  const message = messages[index]

  if (!message) return messages

  if (change.kind === "append") {
    return messages.with(index, {
      ...message,
      text: message.text + change.delta,
      lastSeq: change.seq,
    })
  }

  return messages.with(index, {
    ...message,
    text: message.text + (change.delta ?? ""),
    status: change.status,
    lastSeq: change.seq,
  })
}

/** Folds one event into the projection. Replaying a thread's events from seq 1 rebuilds its messages exactly. */
export function reduce(
  messages: readonly ChatMessage[],
  record: EventRecord,
): readonly ChatMessage[] {
  return applyMessageChange(
    messages,
    messageChangeFor(record, openMessageIn(messages, record.turnId)),
  )
}
