import type { AttachmentRef } from "@vex/core/attachments/schema"
import { parseBotAgentName } from "@vex/core/auth/access"
import { compactionPrompt, messagesToCompact, shouldCompact } from "@vex/core/chat/compaction"
import {
  type ChangesPatch,
  ChangesPatchInput,
  HistoryInput,
  HistoryAfterInput,
  type HistoryAfterPage,
  type HistoryPage,
  SubscribeInput,
  type ThreadReplay,
  type ToolCallDetail,
  ToolCallInput,
} from "@vex/core/chat/history-schema"
import type { ChatMessage } from "@vex/core/chat/messages"
import type { MessageOrigin } from "@vex/core/chat/provenance"
import { compactRecords, WINDOW_MESSAGES } from "@vex/core/chat/replay"
import {
  BranchThreadInput,
  MessageTrailInput,
  RenameThreadInput,
  SendInput,
  ThreadIdInput,
  type ThreadSummary,
} from "@vex/core/chat/schema"
import { toolDetailText } from "@vex/core/chat/tool-calls"
import { cleanTitle, titlePrompt } from "@vex/core/engines/chat-titles"
import { socketError } from "@vex/core/protocol/socket-error"
import { isTimezone } from "@vex/core/routines/schedule"
import { errorMessage } from "@vex/core/utils/errors"
import { generateSummary } from "@vex/engines/summary-gen"
import { generateTitle } from "@vex/engines/title-gen"
import { headAttachment } from "@vex/server/attachments/store"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import {
  compactionOf,
  failCompaction,
  lastContextTokens,
  saveCompaction,
} from "@vex/server/chat/compaction-store"
import { branchForRequest, createChatBranch } from "@vex/server/chat/event-store"
import {
  changesAt,
  eventsAfter,
  lastSeqOf,
  threadMessages,
  threadMessageTrail,
  threadWindow,
  threadWindowAfter,
  toolCallRecords,
  turnOfClientId,
} from "@vex/server/chat/history-store"
import {
  archiveThread,
  createThread,
  firstExchangeToName,
  listThreads,
  openTurnOf,
  renameThread,
  setModelTitle,
  threadExists,
} from "@vex/server/chat/thread-store"
import { setResumeCursor } from "@vex/server/engines/session-store"
import { chatHasTurnOrEvent } from "@vex/server/projects/chat-project-store"
import { routineRows } from "@vex/server/routines/routine-store"

import { withAttachmentPins } from "../../attachment-pins"
import { TIMEZONE_KEY } from "../constants"
import { publishQueue } from "../execution/queue-state"
import type { BotHost } from "../host"
import { answerFromComposer } from "../tools/questions"
import { ensureVectorCheckIn } from "../vector"
import { publishThreads, startUserTurn } from "./events"

/** Chats: the list, branching, compaction, replay for the browser, sending and attachments. */

export function chatList(host: BotHost): ThreadSummary[] {
  return listThreads(host.storage)
}

/** Opens a new, empty chat; every tab gets the new list. */
export function newChat(host: BotHost): ThreadSummary {
  const threadId = createThread(host.storage, Date.now())

  publishThreads(host)

  const created = listThreads(host.storage).find((thread) => thread.id === threadId)

  if (!created) throw socketError("not_found", "The new chat vanished")

  return created
}

export function renameChat(host: BotHost, input: RenameThreadInput): void {
  const { threadId, title } = RenameThreadInput.parse(input)

  renameThread(host.storage, threadId, title)
  publishThreads(host)
}

/**
 * "Branch from here": a new chat holding this one's turns up to and including `turnId`, to try
 * another direction. Refused while a reply is being written; an identical request reuses its
 * existing branch if still visible. A CLI bot starts the branch in a new session, from the handoff
 * summary.
 */
export function branchChat(host: BotHost, input: BranchThreadInput): ThreadSummary {
  const { threadId, turnId, requestId } = BranchThreadInput.parse(input)
  const receipt = branchForRequest(host.storage, { threadId, throughTurnId: turnId, requestId })

  if (receipt === "conflict") {
    throw socketError(
      "conflict",
      "This branch request was already used for a different chat or turn.",
    )
  }

  if (receipt !== null) {
    const existing = listThreads(host.storage).find((thread) => thread.id === receipt)

    if (!existing) throw socketError("not_found", "That branch is no longer available")

    return existing
  }

  if (openTurnOf(host.storage, threadId)) {
    throw socketError("busy", "A reply is still being written in this chat")
  }

  const source = listThreads(host.storage).find((thread) => thread.id === threadId)

  if (!source) throw socketError("not_found", "No such chat")

  const now = Date.now()
  const title = `${source.title ?? "Chat"} (branch)`.slice(0, 80)
  const branchId = createChatBranch(host.storage, {
    threadId,
    throughTurnId: turnId,
    title,
    now,
    requestId,
  })

  if (branchId === null) throw socketError("not_found", "No such finished turn in this chat")

  publishThreads(host)

  const created = listThreads(host.storage).find((thread) => thread.id === branchId)

  if (!created) throw socketError("not_found", "The branch was not created")

  return created
}

/** Hides a chat. A running turn in it must finish first. The last visible chat is replaced. */
export function archiveChat(host: BotHost, input: ThreadIdInput): void {
  const { threadId } = ThreadIdInput.parse(input)

  if (openTurnOf(host.storage, threadId)) {
    throw socketError("busy", "A reply is still being written in this chat")
  }

  archiveThread(host.storage, threadId)

  if (listThreads(host.storage).length === 0) createThread(host.storage, Date.now())

  publishThreads(host)
}

/** The chat's current compaction summary, or null when it never compacted. */
export function compactedOf(
  host: BotHost,
  threadId: number,
): { summary: string; throughSeq: number } | null {
  const state = compactionOf(host.storage, threadId)

  return state.summary ? { summary: state.summary, throughSeq: state.throughSeq } : null
}

/**
 * Compacts a chat before a turn when its context (with the new message) nears the model's
 * window (`shouldCompact`): older messages are summarized by Workers AI and the summary replaces
 * them. A CLI bot then starts a new session from the summary. A failed summary keeps the chat as
 * it was; after two in a row it stops trying. Returns the summary to use, if any.
 */
export async function compactIfNeeded(
  host: BotHost,
  threadId: number,
  loadWindow: () => Promise<number | null>,
): Promise<{ summary: string; throughSeq: number } | null> {
  const state = compactionOf(host.storage, threadId)
  const current = compactedOf(host, threadId)
  const contextTokens = lastContextTokens(host.storage, threadId)

  if (contextTokens === null) return current

  const window = await loadWindow().catch(() => null)
  const messages = threadMessages(host.storage, threadId)
  const incoming = messages.findLast((message) => message.role === "user")?.text.length ?? 0

  const due = shouldCompact({
    contextTokens,
    window,
    incomingChars: incoming,
    compactedAt: state.compactedAt,
    failures: state.failures,
  })

  if (!due) return current

  return compactThread(host, threadId, contextTokens)
}

/**
 * Compacts a chat now, whatever its size (the composer's "Compact first" on a long, idle chat).
 * Same summary and fallbacks as `compactIfNeeded`.
 */
export async function compactNow(
  host: BotHost,
  threadId: number,
): Promise<{ summary: string; throughSeq: number } | null> {
  return compactThread(host, threadId, lastContextTokens(host.storage, threadId) ?? 0)
}

/** Folds the chat's older messages into its summary; on failure the chat stays as it was. */
async function compactThread(
  host: BotHost,
  threadId: number,
  contextTokens: number,
): Promise<{ summary: string; throughSeq: number } | null> {
  const state = compactionOf(host.storage, threadId)
  const current = compactedOf(host, threadId)
  const fold = messagesToCompact(threadMessages(host.storage, threadId), state.throughSeq)

  if (!fold) return current

  try {
    const summary = await generateSummary(
      { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
      compactionPrompt(state.summary, fold.messages),
    )

    if (!summary) throw new Error("The summary came back empty")

    saveCompaction(host.storage, threadId, {
      summary,
      throughSeq: fold.throughSeq,
      contextTokens,
      now: Date.now(),
    })
    // A CLI keeps its own long session: start a new one that begins from the summary.
    setResumeCursor(host.storage, threadId, null)

    return { summary, throughSeq: fold.throughSeq }
  } catch (error) {
    const failures = failCompaction(host.storage, threadId, Date.now())

    console.warn(
      `Compaction of chat ${threadId} failed (${failures} in a row): ${errorMessage(error, "unknown")}`,
    )

    return current
  }
}

/** For a branched chat's new CLI session: the workspace files may or may not match the branch point. */
export function branchNote(host: BotHost, threadId: number): string {
  const [branch] = host.sql<{ thread_id: number }>`
    SELECT thread_id FROM branches WHERE thread_id = ${threadId}`

  return branch
    ? "[This chat is a branch of another, taken at an earlier point. The user may or may not have reverted the files in your workspace to this point; check them before relying on them.]\n\n"
    : ""
}

/** After a chat's first reply, a small model names it. Best effort: a failure keeps the old title. */
export async function nameThread(host: BotHost, threadId: number): Promise<void> {
  const exchange = firstExchangeToName(host.storage, threadId)

  if (!exchange) return

  try {
    const raw = await generateTitle(
      { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
      titlePrompt(exchange.user, exchange.reply),
    )

    const title = cleanTitle(raw)

    if (title && setModelTitle(host.storage, threadId, title)) publishThreads(host)
  } catch {
    // Titles are cosmetic; the first-message title stays.
  }
}

/**
 * Replays a thread for a browser, compacted: from `fromSeq` 0 only its latest turns (`history`
 * pages older ones), else the events after `fromSeq`. Live events then arrive as `events`
 * broadcasts; the reply's `cursor` is the newest seq it covers.
 */
export function subscribe(host: BotHost, input: SubscribeInput): ThreadReplay {
  const { threadId, fromSeq } = SubscribeInput.parse(input)

  if (!threadExists(host.storage, threadId)) throw socketError("not_found", "No such thread")

  const cursor = Math.max(fromSeq, lastSeqOf(host.storage, threadId))

  if (fromSeq > 0) {
    const events = compactRecords(eventsAfter(host.storage, threadId, fromSeq))

    return { events, cursor, window: null }
  }

  const slice = threadWindow(host.storage, threadId, { messages: WINDOW_MESSAGES })

  return {
    events: compactRecords(slice.records),
    cursor,
    window: { fromTurn: slice.fromTurn, hasEarlier: slice.hasEarlier },
  }
}

/** The turns before `beforeTurn`, about a window's worth, compacted like a replay. */
export function history(host: BotHost, input: HistoryInput): HistoryPage {
  const { threadId, beforeTurn } = HistoryInput.parse(input)

  if (!threadExists(host.storage, threadId)) throw socketError("not_found", "No such thread")

  const slice = threadWindow(host.storage, threadId, {
    messages: WINDOW_MESSAGES,
    beforeTurn,
  })

  return {
    events: compactRecords(slice.records),
    fromTurn: slice.fromTurn,
    hasEarlier: slice.hasEarlier,
  }
}

/** A window of turns after a historical turn. */
export function historyAfter(host: BotHost, input: HistoryAfterInput): HistoryAfterPage {
  const { threadId, afterTurn } = HistoryAfterInput.parse(input)

  if (!threadExists(host.storage, threadId)) throw socketError("not_found", "No such thread")

  const slice = threadWindowAfter(host.storage, threadId, afterTurn, WINDOW_MESSAGES)

  return {
    events: compactRecords(slice.records),
    throughTurn: slice.throughTurn,
    hasLater: slice.hasLater,
  }
}

/** Short message previews for the conversation rail, including turns outside the loaded window. */
export function messageTrail(host: BotHost, input: MessageTrailInput): ChatMessage[] {
  const { threadId, afterSeq } = MessageTrailInput.parse(input)

  if (!threadExists(host.storage, threadId)) throw socketError("not_found", "No such thread")

  return threadMessageTrail(host.storage, threadId, afterSeq)
}

/** One `changes` event's patches, which replays leave out (the Changes panel loads them). */
export function changesPatch(host: BotHost, input: ChangesPatchInput): ChangesPatch {
  const { seq } = ChangesPatchInput.parse(input)
  const changes = changesAt(host.storage, seq)

  if (!changes) throw socketError("not_found", "No such change set")

  return { patch: changes.patch, chatPatch: changes.chatPatch }
}

/** One tool call's whole input and result, for a chip whose events carried previews. */
export function toolCall(host: BotHost, input: ToolCallInput): ToolCallDetail {
  const { threadId, turnId, callId } = ToolCallInput.parse(input)
  const { start, end } = toolCallRecords(host.storage, threadId, turnId, callId)

  if (start?.event.type !== "tool_start") throw socketError("not_found", "No such tool call")

  return {
    input: toolDetailText(start.event.input),
    output: end?.event.type === "tool_end" ? toolDetailText(end.event.output) : null,
  }
}

/**
 * Who a `send` comes from: the person's composer, a Desk tap (an action, or a decision on a
 * choice card), an MCP client, or a side chat's opening question.
 */
export type SendSource = "composer" | "desk" | "desk-decision" | "mcp" | "side"

/** Who each source puts in the user's slot, for the permission gate. */
const SOURCE_ORIGIN = {
  composer: "user",
  // The tap is the person's, but its words come from a card the bot wrote.
  desk: "synthetic",
  "desk-decision": "synthetic",
  mcp: "external",
  side: "user",
} satisfies Record<SendSource, MessageOrigin>

/**
 * Starts a turn answering `text` and its files, or queues it while a turn runs (it starts when
 * the thread is free). Only a composer message can answer an open question card in that chat.
 * Repeating a `clientId` returns what it already did.
 */
export async function send(
  host: BotHost,
  input: SendInput,
  source: SendSource = "composer",
): Promise<{ turnId: number | null }> {
  const parsed = SendInput.safeParse(input)

  if (!parsed.success)
    throw socketError("invalid_input", parsed.error.issues[0]?.message ?? "Invalid message")

  const { threadId, text, clientId, timezone } = parsed.data
  const origin = SOURCE_ORIGIN[source]
  const owner = parseBotAgentName(host.name)

  if (!owner) throw socketError("invalid_input", "This bot cannot take files")

  return withAttachmentPins(
    host.env,
    owner.userId,
    parsed.data.attachments,
    async (attachments) => {
      if (timezone && isTimezone(timezone)) {
        await host.storage.put(TIMEZONE_KEY, timezone)
        host.waitUntil(ensureVectorCheckIn(host, timezone))
      }

      const repeated = turnOfClientId(host.storage, clientId)

      if (repeated !== null) return { turnId: repeated }

      if (!threadExists(host.storage, threadId)) throw socketError("not_found", "No such thread")

      // A queued send has a client ID but no event yet, even after its predecessor was interrupted.
      const [queue] = host.sql<{ repeated: number; waiting: number }>`
        SELECT EXISTS (SELECT 1 FROM queued WHERE client_id = ${clientId}) AS repeated,
          EXISTS (SELECT 1 FROM queued WHERE thread_id = ${threadId}) AS waiting`

      if (queue?.repeated) return { turnId: null }

      if (source === "composer") {
        const answered = answerFromComposer(host, {
          threadId,
          text,
          clientId,
          files: attachments.length,
        })

        if (answered !== null) return { turnId: answered }
      }

      if (host.state.placementWrites.has(threadId) && !chatHasTurnOrEvent(host.storage, threadId)) {
        throw socketError("busy", "This chat's workspace is still updating. Wait, then send again.")
      }

      if (
        queue?.waiting ||
        host.state.pendingClosures.has(threadId) ||
        openTurnOf(host.storage, threadId)
      ) {
        const files = attachments.length > 0 ? JSON.stringify(attachments) : null

        host.sql`INSERT OR IGNORE INTO queued
          (thread_id, text, client_id, position, created_at, attachments, origin)
          SELECT ${threadId}, ${text}, ${clientId},
            COALESCE((SELECT MAX(position) FROM queued WHERE thread_id = ${threadId}), 0) + 1,
            ${Date.now()}, ${files}, ${origin}`
        publishQueue(host, threadId)

        return { turnId: null }
      }

      const turnId = startUserTurn(host, threadId, text, clientId, origin, attachments)

      // "Compact first": the summary is in place before the turn reads the chat.
      const run = parsed.data.compact
        ? compactNow(host, threadId).then(() => host.runTurn(threadId, turnId))
        : host.runTurn(threadId, turnId)

      host.waitUntil(run)

      return { turnId }
    },
  )
}

/**
 * Chats with nothing new since `before` (DO RPC for Vector's tidy-up), leaving out the chats a
 * room or a routine writes in, since those must stay.
 */
export function staleChats(
  host: BotHost,
  before: number,
): { id: number; title: string; lastAt: number }[] {
  const kept = new Set([
    ...host.sql<{ thread_id: number }>`SELECT thread_id FROM room_threads`.map((r) => r.thread_id),
    ...routineRows(host.storage).map((routine) => routine.thread_id),
  ])

  return listThreads(host.storage).flatMap((thread) =>
    thread.lastAt < before && !kept.has(thread.id)
      ? [{ id: thread.id, title: thread.title ?? "New chat", lastAt: thread.lastAt }]
      : [],
  )
}

/**
 * Every file id this bot's chats, queue and shared files refer to (DO RPC for the upload sweep).
 */
export function attachmentIds(host: BotHost): string[] {
  const rows = host.sql<{ attachments: string }>`
    SELECT attachments FROM messages WHERE attachments IS NOT NULL
    UNION ALL SELECT attachments FROM queued WHERE attachments IS NOT NULL
    UNION ALL SELECT attachments FROM bot_requests
      WHERE attachments IS NOT NULL AND status != 'done'
    UNION ALL SELECT json_extract(answer, '$.files') AS attachments FROM bot_requests
      WHERE answer IS NOT NULL AND delivered_at IS NULL
    UNION ALL SELECT files AS attachments FROM delegations
      WHERE files IS NOT NULL AND relayed_at IS NULL`

  // Files the bot shared live on their tool_end events.
  const shared = host.sql<{ files: string }>`
    SELECT json_extract(payload, '$.files') AS files
    FROM events
    WHERE type = 'tool_end' AND json_extract(payload, '$.files') IS NOT NULL`

  const files = [...rows.map((row) => row.attachments), ...shared.map((row) => row.files)]

  return files.flatMap((cell) => queuedAttachments(cell).map((ref) => ref.id))
}

/**
 * The owner's stored copy of each attached file (name, type and size from R2, not the
 * client). A file that is not in this user's bucket fails the send.
 */
export async function storedAttachments(
  host: BotHost,
  refs: readonly AttachmentRef[],
): Promise<AttachmentRef[]> {
  if (refs.length === 0) return []

  const owner = parseBotAgentName(host.name)

  if (!owner) throw socketError("invalid_input", "This bot cannot take files")

  const stored = await Promise.all(
    refs.map((ref) => headAttachment(host.env.BLOBS, owner.userId, ref.id)),
  )

  const missing = refs.find((_, index) => !stored[index])

  if (missing) {
    throw socketError("invalid_input", `${missing.name} is no longer uploaded. Attach it again.`)
  }

  return stored.filter((ref) => ref !== null)
}

/** A chat's latest finished messages, oldest first. DO RPC for the MCP tools. */
export function chatTranscript(
  host: BotHost,
  threadId: number,
  limit: number,
): { role: string; text: string }[] {
  if (!threadExists(host.storage, threadId)) throw new Error("No such chat")

  return threadMessages(host.storage, threadId)
    .filter((message) => message.status === "done")
    .slice(-limit)
    .map((message) => ({ role: message.role, text: message.text }))
}
