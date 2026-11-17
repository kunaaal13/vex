import { parseBotAgentName } from "@vex/core/auth/access"
import { checkTurnPrompt } from "@vex/core/commitments/checks"
import { parseReport } from "@vex/core/commitments/report"
import {
  CommitmentChatInput,
  type CommitmentCheckRun,
  RunCommitmentCheckInput,
} from "@vex/core/commitments/schema"
import { turnOfClientId } from "@vex/server/chat/history-store"
import { createThread, renameThread } from "@vex/server/chat/thread-store"

import { publishThreads } from "../conversation/events"
import type { BotHost } from "../host"

/**
 * DO RPC from the UserHub: runs one commitment check as a background turn in the commitment's own
 * chat ("Tracking · …"), at most once per `checkId` (a retry finds the same turn), and returns
 * what the bot reported (null if nothing). The turn may only read and `commitment_report`.
 */
export async function runCommitmentCheck(
  host: BotHost,
  input: RunCommitmentCheckInput,
): Promise<CommitmentCheckRun> {
  const { checkId, commitment } = RunCommitmentCheckInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (owner?.botId !== commitment.botId) throw new Error("This bot is not responsible for it.")

  const threadId = commitmentThread(host, commitment.id, commitment.title)
  const clientId = `check:${checkId}`

  host.sql`INSERT OR IGNORE INTO commitment_turns (check_id, commitment_id, thread_id)
    VALUES (${checkId}, ${commitment.id}, ${threadId})`

  if (turnOfClientId(host.storage, clientId) === null) {
    host.state.checkTurns.set(threadId, checkId)

    await host
      .backgroundTurn({
        threadId,
        text: checkTurnPrompt(commitment),
        clientId,
        label: "Commitment check",
        notify: false,
      })
      .finally(() => host.state.checkTurns.delete(threadId))
  }

  const [row] = host.sql<{ report: string | null }>`
    SELECT report FROM commitment_turns WHERE check_id = ${checkId}`

  return { report: parseReport(row?.report ?? null), threadId }
}

/** The name of a commitment's chat. */
const trackingTitle = (title: string) => `Tracking · ${title}`.slice(0, 60)

/** The chat a commitment's checks run in, made on its first check. */
export function commitmentThread(host: BotHost, commitmentId: string, title: string): number {
  const [mapped] = host.sql<{ thread_id: number }>`
    SELECT thread_id FROM commitment_threads WHERE commitment_id = ${commitmentId}`

  if (mapped) return mapped.thread_id

  const threadId = createThread(host.storage, Date.now())

  renameThread(host.storage, threadId, trackingTitle(title))
  host.sql`INSERT INTO commitment_threads (commitment_id, thread_id) VALUES (${commitmentId}, ${threadId})`
  publishThreads(host)

  return threadId
}

/**
 * DO RPC from the UserHub when the user edits a commitment: this bot's chat for it (made when the
 * bot takes it over), renamed when its title changed.
 */
export function commitmentChat(host: BotHost, input: CommitmentChatInput) {
  const { commitmentId, title } = CommitmentChatInput.parse(input)
  const threadId = commitmentThread(host, commitmentId, title)

  renameThread(host.storage, threadId, trackingTitle(title))
  publishThreads(host)

  return { threadId }
}
