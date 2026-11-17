import { z } from "zod"

/** `threads.id` inside one BotAgent. */
export const ThreadId = z.int().positive()

export type ThreadId = z.infer<typeof ThreadId>

/** One engine turn inside a thread. */
export const TurnId = z.int().positive()

export type TurnId = z.infer<typeof TurnId>

/** Position in a bot's event log; strictly increasing, starts at 1. */
export const Seq = z.int().positive()

export type Seq = z.infer<typeof Seq>

/** Idempotency key the client mints per message; a repeated key is a no-op. */
export const ClientId = z.string().min(1).max(64)

export type ClientId = z.infer<typeof ClientId>
