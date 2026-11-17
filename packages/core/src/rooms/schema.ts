import { BotId } from "@vex/core/bots/schema"
import { z } from "zod"

import { HtmlView } from "../attachments/html-view-schema"
import { AttachmentRef, AttachmentRefs } from "../attachments/schema"

/**
 * Rooms: one chat shared by the user and several of their bots. The roster lives in the UserHub;
 * each room's log lives in its own RoomAgent (`/agents/room-agent/<userId>:<roomId>`).
 */

export const RoomId = z.int().positive()

/** A room as the browser sees it. `botIds` is the speaking order when nobody is @mentioned. */
export const Room = z.object({
  id: RoomId,
  name: z.string(),
  botIds: z.array(BotId),
  createdAt: z.int(),
})

export type Room = z.infer<typeof Room>

const RoomName = z.string().trim().min(1).max(60)
const Members = z.array(BotId).min(1).max(8)

export const CreateRoomInput = z.object({ name: RoomName, botIds: Members })

export type CreateRoomInput = z.infer<typeof CreateRoomInput>

export const UpdateRoomInput = z.object({
  roomId: RoomId,
  name: RoomName.optional(),
  botIds: Members.optional(),
})

export type UpdateRoomInput = z.infer<typeof UpdateRoomInput>

export const RoomIdInput = z.object({ roomId: RoomId })

export type RoomIdInput = z.infer<typeof RoomIdInput>

/** One line of a room's log. `botId` null is the user. `failed` marks a bot that could not answer. */
export const RoomMessage = z.object({
  id: z.int().positive(),
  botId: BotId.nullable(),
  name: z.string(),
  text: z.string(),
  at: z.int(),
  failed: z.boolean(),
  /** Files the user attached, or a bot shared with `file_create`. */
  attachments: z.array(AttachmentRef),
  /** Views a bot rendered with `render_html` (user lines have none). */
  views: z.array(HtmlView),
})

export type RoomMessage = z.infer<typeof RoomMessage>

/** A RoomAgent's live state: the recent log and who is answering now. */
export const RoomState = z.object({
  messages: z.array(RoomMessage),
  /** Message ids pinned by the user, including messages outside the live window. */
  pinned: z.array(z.int().positive()).default([]),
  /** Who is answering, and the chat on its bot the answer is written in (to watch it live). */
  working: z.object({ botId: BotId, name: z.string(), threadId: z.int().positive() }).nullable(),
})

export type RoomState = z.infer<typeof RoomState>

/** Pin or unpin a room message. */
export const RoomPinInput = z.object({ id: z.int().positive(), pinned: z.boolean() })

export type RoomPinInput = z.infer<typeof RoomPinInput>

/** A user message: text, files, or both. */
export const RoomSendInput = z
  .object({
    text: z.string().trim().max(20_000),
    clientId: z.string().min(1).max(100),
    attachments: AttachmentRefs.default([]),
  })
  .refine((input) => input.text.length > 0 || input.attachments.length > 0, {
    message: "Write a message or attach a file",
  })

// What callers send: `attachments` may be left out.
export type RoomSendInput = z.input<typeof RoomSendInput>
