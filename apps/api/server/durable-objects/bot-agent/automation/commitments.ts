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
import { getAgentByName } from "agents"

import { publishThreads } from "../conversation/events"
import type { BotHost } from "../host"

/**
 * DO RPC from the UserHub: starts one commitment check as a background turn in the commitment's
 * own chat ("Tracking · …"), at most once per `checkId`, and returns without waiting for it. The
 * turn may only read and `commitment_report`. While it runs (or on a repeat of a running check)
 * the answer says `running`; when it ends the bot hands the hub its report
 * (`finishCommitmentCheck`), and a repeat after that returns the report.
 */
export function runCommitmentCheck(
  host: BotHost,
  input: RunCommitmentCheckInput,
): CommitmentCheckRun {
  const { checkId, commitment } = RunCommitmentCheckInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (owner?.botId !== commitment.botId) throw new Error("This bot is not responsible for it.")

  const threadId = commitmentThread(host, commitment.id, commitment.title)
  const clientId = `check:${checkId}`

  host.sql`INSERT OR IGNORE INTO commitment_turns (check_id, commitment_id, thread_id)
    VALUES (${checkId}, ${commitment.id}, ${threadId})`

  const ran = turnOfClientId(host.storage, clientId)

  if (ran !== null) {
    return checkRun(host, checkId, threadId, host.state.running.has(ran) || turnOpen(host, ran))
  }

  // Admitted before the first await inside, so a repeat from now on finds this turn.
  const run = host.backgroundTurn({
    threadId,
    text: checkTurnPrompt(commitment),
    clientId,
    origin: "synthetic",
    label: "Commitment check",
    notify: false,
    checkId,
  })

  // The chat was busy: nothing ran, so the hub records the check without a report as before.
  if (turnOfClientId(host.storage, clientId) === null)
    return checkRun(host, checkId, threadId, false)

  const handOver = async () => {
    try {
      await run

      if (!owner) return

      const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
      const done = checkRun(host, checkId, threadId, false)

      await hub.finishCommitmentCheck({ checkId, report: done.report, threadId })
    } catch {
      // The hub asks again when the check's lease runs out, and then gets the stored report.
      console.warn("Could not hand a commitment check's report to the hub.")
    }
  }

  host.waitUntil(handOver())

  return checkRun(host, checkId, threadId, true)
}

/** Whether a turn has not ended yet (still setting up or running). */
function turnOpen(host: BotHost, turnId: number): boolean {
  const [row] = host.sql<{ open: number }>`
    SELECT ended_at IS NULL AS open FROM turns WHERE id = ${turnId}`

  return row?.open === 1
}

/** A check's answer: its report so far, and whether its turn is still running. */
function checkRun(
  host: BotHost,
  checkId: string,
  threadId: number,
  running: boolean,
): CommitmentCheckRun {
  const [row] = host.sql<{ report: string | null }>`
    SELECT report FROM commitment_turns WHERE check_id = ${checkId}`

  return { report: running ? null : parseReport(row?.report ?? null), threadId, running }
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
