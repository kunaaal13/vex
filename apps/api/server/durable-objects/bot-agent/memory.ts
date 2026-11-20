import { parseBotAgentName } from "@vex/core/auth/access"
import {
  MemoryHistoryInput,
  type MemoryRevision,
  RestoreMemoryInput,
} from "@vex/core/memory/history-schema"
import {
  applyReview,
  parseReview,
  reviewPrompt,
  reviewThreshold,
  userLines,
} from "@vex/core/memory/review"
import { memoryForPrompt } from "@vex/core/memory/rules"
import {
  DeleteMemoryInput,
  type MemoryFileSummary,
  MemoryPathInput,
  WriteMemoryInput,
} from "@vex/core/memory/schema"
import { socketError } from "@vex/core/protocol/socket-error"
import { MEMORY_FILE } from "@vex/core/tools/builtin-catalog"
import { errorMessage } from "@vex/core/utils/errors"
import { isUndefined } from "@vex/core/utils/guards"
import { workersAiText } from "@vex/engines/summary-gen"
import { commitStagedMemory, saveMemory } from "@vex/server/memory/commit"
import {
  botAuthor,
  memoryHead,
  memoryRevisions,
  restoreTarget,
  USER_AUTHOR,
} from "@vex/server/memory/history"
import { discardStaged } from "@vex/server/memory/stage"
import {
  deleteMemory,
  isMemoryPath,
  listMemoryFiles,
  readMemory,
  writeMemory,
} from "@vex/server/memory/store"

import { REVIEW_AUTHOR } from "./constants"
import type { BotHost } from "./host"

/** The bot's memory files: the memory page, staged writes per turn, and the background review. */

export function memoryFileList(host: BotHost): MemoryFileSummary[] {
  return listMemoryFiles(host.storage)
}

export function readMemoryFile(host: BotHost, input: MemoryPathInput) {
  const { path } = MemoryPathInput.parse(input)
  const file = isMemoryPath(path) ? readMemory(host.storage, path) : null

  if (!file) throw socketError("not_found", `No memory file ${path}`)

  return { path, body: file.body, rev: file.rev }
}

/**
 * Writes a memory file from the memory page, unless it changed since the editor loaded it
 * (`expectedRev`); the bot reads it from its next turn. The change goes into the file's history.
 */
export function writeMemoryFile(host: BotHost, input: WriteMemoryInput): void {
  const { path, body, expectedRev } = WriteMemoryInput.parse(input)

  if (!isMemoryPath(path)) {
    throw socketError(
      "invalid_input",
      "Use a path like notes/people.md (letters, digits, dashes, ending in .md)",
    )
  }

  host.storage.transactionSync(() => {
    assertMemoryRev(host, path, expectedRev)
    writeMemory(host.storage, path, body, Date.now(), USER_AUTHOR)
  })
}

/** Deletes a memory file the user saw at `expectedRev`; its history keeps every version. */
export function deleteMemoryFile(host: BotHost, input: DeleteMemoryInput): void {
  const { path, expectedRev } = DeleteMemoryInput.parse(input)

  host.storage.transactionSync(() => {
    assertMemoryRev(host, path, expectedRev)
    deleteMemory(host.storage, path, Date.now(), USER_AUTHOR)
  })
}

/** Memory history: who changed which file, when, and from which chat; newest first. */
export function memoryHistory(host: BotHost, input: MemoryHistoryInput): MemoryRevision[] {
  const { path } = MemoryHistoryInput.parse(input)

  return memoryRevisions(host.storage, path ?? null)
}

/** Restores a version of a memory file as a new one (a deleted version deletes the file). */
export function restoreMemory(host: BotHost, input: RestoreMemoryInput): void {
  const { id, expectedRevision } = RestoreMemoryInput.parse(input)

  host.storage.transactionSync(() => {
    const target = restoreTarget(host.storage, id, expectedRevision)
    const author = { ...USER_AUTHOR, restoredFrom: id }
    const now = Date.now()

    if (target.body === null) deleteMemory(host.storage, target.path, now, author)
    else writeMemory(host.storage, target.path, target.body, now, author)
  })
}

/** Throws `conflict` when a memory file is no longer at the revision the user edited. */
export function assertMemoryRev(host: BotHost, path: string, expectedRev: number): void {
  const current = readMemory(host.storage, path)?.rev ?? 0

  if (current !== expectedRev) {
    throw socketError(
      "conflict",
      `${path} changed since you opened it. Copy your text, reopen the file and try again.`,
    )
  }
}

/** MEMORY.md as the prompt shows it: struck and expired entries hidden. */
export function promptMemoryOf(host: BotHost): string | null {
  const body = readMemory(host.storage, MEMORY_FILE)?.body

  return isUndefined(body) ? null : memoryForPrompt(body, Date.now())
}

/** Counts a finished chat turn; past the threshold, reviews memory in the background. */
export function countTurnForReview(host: BotHost): void {
  host.sql`INSERT INTO memory_review (id, turns_since) VALUES (1, 1)
    ON CONFLICT (id) DO UPDATE SET turns_since = turns_since + 1`

  const [row] = host.sql<{ turns_since: number; reviews: number }>`
    SELECT turns_since, reviews FROM memory_review WHERE id = 1`

  if (!row || row.turns_since < reviewThreshold(row.reviews) || host.state.reviewing) return

  host.state.reviewing = true
  host.waitUntil(
    reviewMemory(host).finally(() => {
      host.state.reviewing = false
    }),
  )
}

/**
 * Background memory review: one tool-less Workers AI call reads the chats since the last review
 * and MEMORY.md, and proposes entries to add, update or forget (`@vex/core/tools/memory-review`).
 * The user's own lines never change. Saved as one revision by "system"; a failed call waits for
 * the next threshold.
 */
export async function reviewMemory(host: BotHost): Promise<void> {
  const [state] = host.sql<{ reviews: number; last_seq: number }>`
    SELECT reviews, last_seq FROM memory_review WHERE id = 1`

  const since = state?.last_seq ?? 0

  const rows = host.sql<{ role: string; text: string; last_seq: number }>`
    SELECT role, text, last_seq FROM messages
    WHERE status = 'done' AND first_seq > ${since} ORDER BY first_seq`

  const conversation = rows
    .map((row) => `${row.role === "user" ? "User" : "Assistant"}: ${row.text}`)
    .join("\n\n")

  const lastSeq = rows.at(-1)?.last_seq ?? since
  const body = readMemory(host.storage, MEMORY_FILE)?.body ?? ""
  const head = memoryHead(host.storage, MEMORY_FILE)

  const revisions = memoryRevisions(host.storage, MEMORY_FILE)
    .toReversed()
    .map((revision) => ({ body: revision.body, actor: revision.actor }))

  const owned = userLines(revisions)
  const now = Date.now()

  try {
    const text = await workersAiText(
      { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
      reviewPrompt(body, owned, conversation, new Date(now).toISOString().slice(0, 10)),
      { purpose: "memory-review", maxOutputTokens: 800 },
    )

    const review = parseReview(text)

    if (review) {
      if (memoryHead(host.storage, MEMORY_FILE) !== head) return

      const applied = applyReview(body, review, owned, now)

      if (applied.changes > 0) {
        saveMemory(host.storage, MEMORY_FILE, applied.body, now, REVIEW_AUTHOR)
      }
    }
  } catch (error) {
    console.warn(`Memory review failed: ${errorMessage(error, "unknown")}`)
  }

  // Counted as done either way: the next review starts from here, after the next threshold.
  host.sql`UPDATE memory_review SET turns_since = 0, reviews = reviews + 1,
    last_seq = ${lastSeq}, at = ${now} WHERE id = 1`
}

/**
 * A turn's staged memory writes, settled as it ends: kept when it finished, dropped when it was
 * stopped or failed, so memory never holds half of a run.
 */
export function settleMemory(
  host: BotHost,
  threadId: number,
  turnId: number,
  finished: boolean,
): void {
  const owner = parseBotAgentName(host.name)

  if (!finished || !owner) {
    discardStaged(host.storage, turnId)

    return
  }

  const author = botAuthor({ botId: owner.botId, threadId, turnId })
  const { skipped } = commitStagedMemory(host.storage, turnId, Date.now(), author)

  if (skipped.length > 0) {
    console.warn(`Turn ${turnId}: ${skipped.join(", ")} changed meanwhile; its writes were dropped`)
  }
}
