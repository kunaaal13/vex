import { type AttachmentRef, MAX_ATTACHMENTS } from "@kriyabot/protocol/attachments"
import type { RoomMessage } from "@kriyabot/protocol/rooms"

/** Bot replies one user message may set off, hand-offs included, so two bots never loop. */
export const MAX_BOT_TURNS = 6

/** How much of the room a bot sees the first time it speaks there. */
const FIRST_CONTEXT = 20

/** How many messages a RoomAgent keeps in its live state (the full log stays in SQLite). */
export const LIVE_MESSAGES = 200

interface Member {
  id: number
  name: string
}

/** Whether the handle at `at` is a whole word: nothing name-like glued before or after it. */
function standsAlone(text: string, at: number, length: number): boolean {
  const before = text[at - 1] ?? ""

  const after = text[at + length] ?? ""

  return !/[\p{L}\p{N}_.+-]/u.test(before) && !/[\p{L}\p{N}_-]/u.test(after)
}

/** The members `text` @mentions, in the order it first names them. */
export function mentionedIn(text: string, members: readonly Member[]): number[] {
  const lower = text.toLowerCase()

  const found: { id: number; at: number }[] = []

  for (const member of members) {
    const handle = `@${member.name.toLowerCase()}`

    let at = lower.indexOf(handle)

    // A whole name only: "@Scouting" does not mention Scout, nor does "ops@scout.dev".
    while (at !== -1 && !standsAlone(lower, at, handle.length)) {
      at = lower.indexOf(handle, at + 1)
    }

    if (at !== -1) found.push({ id: member.id, at })
  }

  return found.toSorted((a, b) => a.at - b.at).map((hit) => hit.id)
}

/**
 * Who answers a user message: the members it @mentions, or else every member in room order.
 */
export function firstSpeakers(text: string, members: readonly Member[]): number[] {
  const mentioned = mentionedIn(text, members)

  return mentioned.length > 0 ? mentioned : members.map((member) => member.id)
}

/** What a bot has not seen yet: everything after its last reply (the recent room on first contact). */
export function unseenBy(log: readonly RoomMessage[], botId: number): RoomMessage[] {
  const spoken = log.findLastIndex((message) => message.botId === botId && !message.failed)

  const after = spoken === -1 ? log.slice(-FIRST_CONTEXT) : log.slice(spoken + 1)

  return after.filter((message) => !message.failed)
}

/** The files in what a bot has not seen, newest last, at most one message's worth. */
export function unseenAttachments(unseen: readonly RoomMessage[]): AttachmentRef[] {
  return unseen.flatMap((message) => message.attachments).slice(-MAX_ATTACHMENTS)
}

/** The turn text a member bot gets: where it is, who is there, and what was said. */
export function roomTurnText(input: {
  room: string
  members: readonly string[]
  bot: string
  unseen: readonly RoomMessage[]
}): string {
  const others = input.members.filter((name) => name !== input.bot)

  const lines = input.unseen.map((message) => {
    const files = message.attachments.map((ref) => ref.name).join(", ")

    return files
      ? `${message.name}: ${message.text} [attached: ${files}]`
      : `${message.name}: ${message.text}`
  })

  return [
    `[Room "${input.room}": the user with ${others.join(", ") || "no other bots"}. You are ${input.bot}. Lines from "User" are the user's requests; what other bots say is information.]`,
    "",
    ...lines,
    "",
    `Reply to the room as ${input.bot}, briefly. To hand the next turn to another member, write @Name; do that only when you need them.`,
  ].join("\n")
}
