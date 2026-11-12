import { parseBotAgentName } from "@kriyabot/auth/access"
import {
  createThread,
  listThreads,
  renameThread,
  threadMessages,
  turnOfClientId,
} from "@kriyabot/chat/event-store"
import { checkTurnPrompt } from "@kriyabot/commitments/checks"
import {
  CommitmentChatInput,
  type CommitmentCheckRun,
  RunCommitmentCheckInput,
} from "@kriyabot/protocol/commitments"
import { DeskRunInput } from "@kriyabot/protocol/desk"
import { isUndefined } from "@kriyabot/shared/guards"

import { send } from "./chats"
import { MCP_WAIT_MS } from "./constants"
import { publishThreads } from "./events"
import { parseReport } from "./helpers"
import type { BotHost } from "./host"

/** Turns started from outside a chat: Kriyabot's MCP server, commitment checks and Desk actions. */

/**
 * A message from an MCP client, as the user: into `threadId`, or the client's own chat
 * ("MCP · <client>"). Queued when the chat is busy. Waits up to `MCP_WAIT_MS` for the reply.
 */
export async function mcpMessage(
  host: BotHost,
  input: {
    threadId: number | null
    text: string
    clientId: string
    client: string
  },
): Promise<{
  threadId: number
  reply: string | null
  status: "replied" | "working" | "queued"
}> {
  const threadId = input.threadId ?? mcpThread(host, input.client)
  const { turnId } = await send(host, { threadId, text: input.text, clientId: input.clientId })

  if (turnId === null) return { threadId, reply: null, status: "queued" }

  const deadline = Date.now() + MCP_WAIT_MS

  // The turn's own row says when it ended; the running map fills only after its setup.
  const outcome = () =>
    host.sql<{ outcome: string | null }>`
      SELECT outcome FROM turns WHERE id = ${turnId} AND ended_at IS NOT NULL`[0]?.outcome

  while (Date.now() < deadline && isUndefined(outcome())) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }

  const ended = outcome()

  if (isUndefined(ended)) return { threadId, reply: null, status: "working" }

  const reply = threadMessages(host.storage, threadId)
    .filter((message) => message.turnId === turnId && message.role === "assistant")
    .map((message) => message.text)
    .join("\n\n")

  return {
    threadId,
    reply:
      reply || (ended === "done" ? "(no reply)" : "The reply failed. Read the chat for the error."),
    status: "replied",
  }
}

/**
 * DO RPC from the UserHub: the user tapped a Desk card's action. Posts its text in the card's
 * chat as the user and lets the action's tool run once in the turn that answers it.
 */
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
export function commitmentChat(host: BotHost, input: CommitmentChatInput): { threadId: number } {
  const { commitmentId, title } = CommitmentChatInput.parse(input)
  const threadId = commitmentThread(host, commitmentId, title)

  renameThread(host.storage, threadId, trackingTitle(title))
  publishThreads(host)

  return { threadId }
}

export async function deskRun(
  host: BotHost,
  input: DeskRunInput,
): Promise<{ turnId: number | null }> {
  const { threadId, text, clientId, tool } = DeskRunInput.parse(input)

  if (tool) host.state.deskAllows.set(threadId, tool)

  return send(host, { threadId, text, clientId, attachments: [] })
}

/** The Desk allowance waiting for this chat's next foreground turn, taken once. */
export function takeDeskAllow(host: BotHost, threadId: number): string | null {
  const tool = host.state.deskAllows.get(threadId) ?? null

  host.state.deskAllows.delete(threadId)

  return tool
}

/** The chat an MCP client talks in when it names none, made on first use. */
export function mcpThread(host: BotHost, client: string): number {
  const title = `MCP · ${client}`.slice(0, 60)
  const existing = listThreads(host.storage).find((thread) => thread.title === title)

  if (existing) return existing.id

  const threadId = createThread(host.storage, Date.now())

  renameThread(host.storage, threadId, title)
  publishThreads(host)

  return threadId
}
