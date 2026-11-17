import { z } from "zod"

/** USER.md: what every bot knows about the user. */
export const SetUserMemoryInput = z.object({ body: z.string().max(20_000) })

export type SetUserMemoryInput = z.infer<typeof SetUserMemoryInput>

/** A Settings save of USER.md that applies only over the version the editor loaded. */
export const WriteUserMemoryInput = SetUserMemoryInput.extend({
  expectedUpdatedAt: z.int().nullable(),
})

export type WriteUserMemoryInput = z.infer<typeof WriteUserMemoryInput>

/** One memory file as the memory page lists it. */
export const MemoryFileSummary = z.object({
  path: z.string(),
  size: z.int(),
  updatedAt: z.int(),
  /** Bumped on every write; a save sends the one it started from. */
  rev: z.int().positive(),
})

export type MemoryFileSummary = z.infer<typeof MemoryFileSummary>

export const MemoryPathInput = z.object({ path: z.string().min(1).max(120) })

export type MemoryPathInput = z.infer<typeof MemoryPathInput>

/**
 * Replace (or create) a memory file from the memory page. `expectedRev` is the revision the editor
 * loaded (0 for a new file); a file changed since is not overwritten.
 */
export const WriteMemoryInput = z.object({
  path: z.string().min(1).max(120),
  body: z.string().max(20_000),
  expectedRev: z.int().nonnegative(),
})

export type WriteMemoryInput = z.infer<typeof WriteMemoryInput>

/** Delete a memory file, only if it is still the revision the user saw. */
export const DeleteMemoryInput = MemoryPathInput.extend({ expectedRev: z.int().positive() })

export type DeleteMemoryInput = z.infer<typeof DeleteMemoryInput>
