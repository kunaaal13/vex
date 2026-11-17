import { z } from "zod"

/** The chat turn a bot's memory write came from. */
export const MemorySource = z.object({
  botId: z.int().positive(),
  threadId: z.int().positive(),
  turnId: z.int().positive(),
})

export type MemorySource = z.infer<typeof MemorySource>

/**
 * Who made a memory change: `user`, `bot:<id>` or `system`, the bot's chat turn when a bot wrote
 * it, and the revision a restore copied. Always set by the server, never from model arguments.
 */
export const MemoryAuthor = z.object({
  actor: z.string().min(1).max(120),
  source: MemorySource.nullable(),
  restoredFrom: z.int().positive().nullable(),
})

export type MemoryAuthor = z.infer<typeof MemoryAuthor>

/** One saved version of a memory file; a null `body` records that the file was deleted. */
export const MemoryRevision = MemoryAuthor.extend({
  id: z.int().positive(),
  path: z.string(),
  revision: z.int().positive(),
  body: z.string().nullable(),
  at: z.int(),
})

export type MemoryRevision = z.infer<typeof MemoryRevision>

/** One file's history, or every file's (deleted ones too) when `path` is left out. */
export const MemoryHistoryInput = z.object({ path: z.string().min(1).max(120).optional() })

export type MemoryHistoryInput = z.infer<typeof MemoryHistoryInput>

/**
 * Restore a version as a new one. `expectedRevision` is the newest revision the user saw for that
 * file, so a change made meanwhile is never overwritten silently.
 */
export const RestoreMemoryInput = z.object({
  id: z.int().positive(),
  expectedRevision: z.int().positive(),
})

export type RestoreMemoryInput = z.infer<typeof RestoreMemoryInput>

/** DO RPC from a BotAgent's `user_memory_write`: the new USER.md and the turn that wrote it. */
export const BotUserMemoryInput = MemorySource.extend({ body: z.string().max(20_000) })

export type BotUserMemoryInput = z.infer<typeof BotUserMemoryInput>
