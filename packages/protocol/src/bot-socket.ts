import { z } from "zod"

import { EventRecord, MAX_MESSAGE_LENGTH } from "./event-log"
import { ClientId, ThreadId } from "./ids"

/** Messages on a browser ↔ BotAgent WebSocket. Inputs are callable arguments; server messages are broadcasts. */

/** Start a turn with the user's text. */
export const SendInput = z.object({
  threadId: ThreadId,
  text: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
  clientId: ClientId,
})

export type SendInput = z.infer<typeof SendInput>

/** Replay the thread's events after `fromSeq` (0 for all), then stream live ones. */
export const SubscribeInput = z.object({
  threadId: ThreadId,
  fromSeq: z.int().nonnegative(),
})

export type SubscribeInput = z.infer<typeof SubscribeInput>

export const SocketErrorCode = z.enum(["busy", "invalid_input", "not_found", "engine_failed"])

export type SocketErrorCode = z.infer<typeof SocketErrorCode>

export const EventsMessage = z.object({
  type: z.literal("events"),
  threadId: ThreadId,
  events: z.array(EventRecord),
})

export const SocketErrorMessage = z.object({
  type: z.literal("error"),
  code: SocketErrorCode,
  message: z.string(),
})

export const ServerMessage = z.discriminatedUnion("type", [EventsMessage, SocketErrorMessage])

export type ServerMessage = z.infer<typeof ServerMessage>
