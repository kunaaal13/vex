import { z } from "zod"

import { isUndefined } from "../utils/guards"
import type { MessageSpeaker } from "./second-opinion-schema"

/**
 * Where the text in a chat's user slot came from, recorded on the `user_msg` event when it is
 * appended, and how the permission gate splits it into trusted intent and untrusted information.
 * Pure.
 */

/**
 * Who put a message in the user's slot. `user`: the person typed it. `room`: a Room block, whose
 * `User:` lines are the person's and whose other lines are bots'. `synthetic`: Vex wrote it (a
 * continuation, a retry, relayed answers, a Desk tap, a routine or check-in prompt). `external`:
 * it came from outside the app (a webhook delivery, an MCP client, another bot's request).
 */
export const MessageOrigin = z.enum(["user", "room", "synthetic", "external"])

export type MessageOrigin = z.infer<typeof MessageOrigin>

/** How relayed answers from one asked bot start (`answersMessage`). */
export const ONE_ANSWER_LEAD =
  "[The answer to what you asked another bot. Carry on with the task in this chat; do not ask for what it already answered.]"

/** How relayed answers from several asked bots start (`answersMessage`). */
export const MANY_ANSWERS_LEAD =
  "[The answers to what you asked other bots. Carry on with the task in this chat; do not ask for what they already answered.]"

/** How a stuck delegated turn's second attempt starts (`retryText`). */
export const RETRY_LEAD =
  "[Your first attempt at this went quiet for 10 minutes and was stopped. Try again, more directly.]"

/**
 * Text shapes Vex writes into the user slot, for events logged before origins were recorded.
 * Matched after any `RETRY_LEAD`, so a retried room or relayed block keeps its shape.
 */
const LEGACY_UNTRUSTED_PREFIX =
  /^\[(?:Email|Webhook|From\s|Request from\s|Answer from\s|The answers? to what you asked|Tool|Delivery body\s|Attached file\s|Watching|Diagnosis)/i

const ROOM_HEADER_PREFIX = /^\[Room\s+"[^"]+":/i
const ROOM_USER_LINE = /^User:\s*(.*)$/
const ROOM_SPEAKER_LINE = /^[A-Z][\w .-]{0,40}:\s/

/**
 * Client id prefixes of turns Vex starts by itself rather than from the person's own message. A
 * legacy fallback for turns whose first event records no origin.
 */
const SYNTHETIC_CLIENT_PREFIXES = [
  "continue:",
  "edge:",
  "relay:",
  "desk-",
  "check:",
  "hook:",
  "routine:",
  "limit:",
  "link:",
  "opinion:",
  "side:",
  "room:",
  "branch:",
  "mcp:",
]

/** Whether a turn's `clientId` represents a synthetic/automated wake rather than direct human chat. */
export function isSyntheticTurnClientId(clientId: string | null): boolean {
  if (!clientId) return false

  return SYNTHETIC_CLIENT_PREFIXES.some((prefix) => clientId.startsWith(prefix))
}

/** Extracts only the human user's words from a Room turn block, treating bot lines as untrusted. */
export function extractRoomHumanText(roomTurnText: string): string {
  const lines = roomTurnText.split("\n")
  const userLines: string[] = []
  let capturingUser = false

  for (const line of lines) {
    const userMatch = ROOM_USER_LINE.exec(line)

    if (userMatch) {
      capturingUser = true
      const body = userMatch[1]?.trim()

      if (body) userLines.push(body)

      continue
    }

    if (line.startsWith("[") || ROOM_SPEAKER_LINE.test(line)) {
      capturingUser = false
      continue
    }

    if (capturingUser && line.trim()) {
      userLines.push(line.trim())
    }
  }

  return userLines.join("\n").trim()
}

/** A user-slot message as the classifier reads it. */
export interface UserSlotMessage {
  text: string
  /** Set when someone else said it in the user's place (a second opinion). */
  speaker?: MessageSpeaker | undefined
  /** Absent on events logged before origins were recorded. */
  origin?: MessageOrigin | undefined
}

/** A user-slot message split into what the person asked and what is only information. */
export interface TrustSplit {
  trusted: string | null
  untrusted: string | null
}

/** A Room block: the `User:` lines are trusted, the whole block is information too. */
function roomSplit(text: string): TrustSplit {
  return { trusted: extractRoomHumanText(text) || null, untrusted: text }
}

/** The text-shape rules for a message logged before its origin was recorded. */
function legacySplit(text: string): TrustSplit {
  const body = text.startsWith(RETRY_LEAD) ? text.slice(RETRY_LEAD.length).trimStart() : text

  if (ROOM_HEADER_PREFIX.test(body)) return roomSplit(text)

  if (body !== text || text.includes("· information]") || LEGACY_UNTRUSTED_PREFIX.test(body)) {
    return { trusted: null, untrusted: text }
  }

  return { trusted: text, untrusted: null }
}

/**
 * Separates trusted human user intent from untrusted external or inter-bot messages in a thread's
 * user-slot event. The recorded origin decides; a message without one falls back to its text.
 * Everything in a `background` turn, and anything a `speaker` said, is information only.
 */
export function extractTrustedUserText(message: UserSlotMessage, background: boolean): TrustSplit {
  const trimmed = message.text.trim()

  if (!trimmed) return { trusted: null, untrusted: null }

  if (background || !isUndefined(message.speaker)) return { trusted: null, untrusted: trimmed }

  switch (message.origin) {
    case "user":
      return { trusted: trimmed, untrusted: null }
    case "room":
      return roomSplit(trimmed)
    case "synthetic":
    case "external":
      return { trusted: null, untrusted: trimmed }
  }

  // Logged before origins were recorded: its text shape is all there is to go on.
  return legacySplit(trimmed)
}

/**
 * Whether a user-slot message carries words from outside Vex and the person: a webhook, an MCP
 * client, a Room's other members, another bot's answer or a second opinion. Vex's own prompts (a
 * routine's saved prompt, a continuation) do not, even though a background turn trusts neither.
 */
export function carriesOutsideText(message: UserSlotMessage): boolean {
  const trimmed = message.text.trim()

  if (!trimmed) return false

  if (!isUndefined(message.speaker)) return true

  const body = trimmed.startsWith(RETRY_LEAD)
    ? trimmed.slice(RETRY_LEAD.length).trimStart()
    : trimmed

  if (body.startsWith(ONE_ANSWER_LEAD) || body.startsWith(MANY_ANSWERS_LEAD)) return true

  switch (message.origin) {
    case "user":
    case "synthetic":
      return false
    case "room":
    case "external":
      return true
  }

  return legacySplit(trimmed).untrusted !== null
}
