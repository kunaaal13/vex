import { attachmentNote, type LoadedAttachment } from "@kriyabot/attachments/content"
import type { TurnInput } from "@kriyabot/protocol/turn-input"
import type { FilePart, ImagePart, ModelMessage, TextPart } from "ai"

/** Turning a turn's attached files into AI SDK message parts. Pure. */

/** How many of a thread's newest attachments a turn loads; older ones become one-line notes. */
export const TURN_ATTACHMENTS = 10

type UserPart = TextPart | ImagePart | FilePart

/** One loaded attachment as a message part. */
function partOf(file: LoadedAttachment): UserPart {
  if (file.kind === "text") return { type: "text", text: file.text }

  if (file.kind === "note") return { type: "text", text: file.note }

  if (file.kind === "image") return { type: "image", image: file.data, mediaType: file.mime }

  return { type: "file", data: file.data, mediaType: file.mime, filename: file.ref.name }
}

/**
 * The turn's messages for AI SDK: user messages with attachments get the user's text, then one
 * part per file (bytes, text, or a note). Attachments not in `loaded` (older than the turn
 * loads) appear as a one-line note.
 */
export function modelMessages(
  input: TurnInput,
  loaded: ReadonlyMap<string, LoadedAttachment>,
): ModelMessage[] {
  return input.messages.map((message): ModelMessage => {
    if (message.role === "assistant") return { role: "assistant", content: message.content }

    const refs = message.attachments ?? []

    if (refs.length === 0) return { role: "user", content: message.content }

    const files = refs.map((ref): UserPart => {
      const file = loaded.get(ref.id)

      return file ? partOf(file) : { type: "text", text: attachmentNote(ref, "attached earlier") }
    })

    const text: UserPart[] = message.content ? [{ type: "text", text: message.content }] : []

    return { role: "user", content: [...text, ...files] }
  })
}
