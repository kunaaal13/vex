import { isUndefined } from "@vex/core/utils/guards"
import { threadMessages } from "@vex/server/chat/history-store"
import { createThread, listThreads, renameThread } from "@vex/server/chat/thread-store"

import { MCP_WAIT_MS } from "./constants"
import { send } from "./conversation/chats"
import { publishThreads } from "./conversation/events"
import type { BotHost } from "./host"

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
  const { turnId } = await send(
    host,
    { threadId, text: input.text, clientId: input.clientId },
    "mcp",
  )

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
    .flatMap((message) =>
      message.turnId === turnId && message.role === "assistant" ? [message.text] : [],
    )
    .join("\n\n")

  return {
    threadId,
    reply:
      reply || (ended === "done" ? "(no reply)" : "The reply failed. Read the chat for the error."),
    status: "replied",
  }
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
