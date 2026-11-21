import type { GuestOpinion } from "@vex/core/chat/second-opinion-schema"
import { threadMessages, turnOfClientId } from "@vex/server/chat/history-store"

import type { BotHost } from "../host"
import type { GuestEngine } from "../types"

/**
 * A second opinion's round on the guest's side: one read-only background turn per round, keyed by
 * its client id, so a replayed ask gets the same answer (or `running`) instead of a failure.
 */

/** One round to answer: in which chat, under which client id, with what brief and engine. */
export interface GuestRound {
  threadId: number
  clientId: string
  text: string
  engine: GuestEngine
}

/**
 * Answers the round as a read-only background turn on the engine asked for. Throws when the turn
 * could not run or failed, so the host shows why; a round asked before is answered from its turn.
 */
export async function answerGuestRound(host: BotHost, round: GuestRound): Promise<GuestOpinion> {
  const { threadId, clientId, text, engine } = round
  const asked = askedBefore(host, threadId, clientId)

  if (asked) return asked

  const run = await host.backgroundTurn({
    threadId,
    text,
    clientId,
    origin: "synthetic",
    label: "Second opinion",
    notify: false,
    watched: true,
    guest: engine,
  })

  if (run.status === "busy")
    throw new Error("The guest is busy in that chat. Continue to ask again.")

  // Started between the check above and this turn: the same answer as a repeat gets.
  if (run.status === "duplicate") {
    return askedBefore(host, threadId, clientId) ?? { text: "", running: true }
  }

  if (run.status === "stop_unconfirmed") throw new Error(run.reply)

  return guestAnswer(host, threadId, run.turnId, run.reply)
}

/**
 * A round asked before (a replayed step): its answer once its turn (or the stuck turn's retry)
 * has ended, else `running`, so the repeat never reads as a failure; null when never asked.
 */
function askedBefore(host: BotHost, threadId: number, clientId: string): GuestOpinion | null {
  const turnId =
    turnOfClientId(host.storage, `${clientId}:retry`) ?? turnOfClientId(host.storage, clientId)

  if (turnId === null) return null

  const [ended] = host.sql<{ open: number }>`
    SELECT ended_at IS NULL AS open FROM turns WHERE id = ${turnId}`

  if (ended?.open !== 0) return { text: "", running: true }

  const reply = threadMessages(host.storage, threadId)
    .flatMap((message) =>
      message.turnId === turnId && message.role === "assistant" ? [message.text] : [],
    )
    .join("\n\n")

  return guestAnswer(host, threadId, turnId, reply)
}

/** A finished guest turn's answer; throws its error when it failed, so the host shows why. */
function guestAnswer(host: BotHost, threadId: number, turnId: number, reply: string): GuestOpinion {
  const failed = threadMessages(host.storage, threadId).find(
    (message) => message.turnId === turnId && message.status === "error",
  )

  if (failed) throw new Error(failed.text)

  return { text: reply }
}
