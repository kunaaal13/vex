import { parseBotAgentName } from "@vex/core/auth/access"
import {
  cleanNextPrompt,
  type NextPromptSource,
  nextPromptPrompt,
  nextPromptSource,
} from "@vex/core/chat/next-prompt"
import {
  NextPrompt,
  NextPromptInput,
  OpenSideChatInput,
  type SendInput,
  ThreadIdInput,
  type ThreadSummary,
} from "@vex/core/chat/schema"
import {
  bringBackPrompt,
  cleanNote,
  freshNotes,
  notesSection,
  SIDE_CHAT_IDLE_MS,
  sideChatBrief,
  sideChatExpiry,
  sideChatTitle,
} from "@vex/core/chat/side-chats"
import { engineById } from "@vex/core/engines/catalog"
import { socketError } from "@vex/core/protocol/socket-error"
import { errorMessage } from "@vex/core/utils/errors"
import { sha256Text } from "@vex/core/utils/hash"
import { SecretRedactor } from "@vex/core/vault/redact"
import { generateNextPrompt } from "@vex/engines/next-prompt-gen"
import { workersAiText } from "@vex/engines/summary-gen"
import { threadMessages } from "@vex/server/chat/history-store"
import {
  bringBackSource,
  bringBackSourceCurrent,
  createSideChat,
  lastTurnOf,
  markBroughtBack,
  notesOf,
  sideChatForRequest,
  sideChatOf,
  turnBefore,
} from "@vex/server/chat/side-chat-store"
import { archiveThread, listThreads, openTurnOf, threadExists } from "@vex/server/chat/thread-store"
import { getAgentByName } from "agents"

import type { BotHost } from "../host"
import { send } from "./chats"
import { append, publishThreads } from "./events"

/**
 * Side chats (`/btw`) and the composer's suggested next prompt: forking a chat to ask on the side,
 * folding what it found back as a note, archiving idle side chats, and one-line suggestions.
 */

const summaryOf = (host: BotHost, threadId: number): ThreadSummary | undefined =>
  listThreads(host.storage).find((thread) => thread.id === threadId)

/**
 * Forks `threadId` through its newest finished turn into a side chat and asks `text` there. The
 * chat itself keeps running whatever it was doing. A repeat from the same parent reuses its fork.
 */
export async function openSideChat(
  host: BotHost,
  input: OpenSideChatInput,
): Promise<ThreadSummary> {
  const { threadId, text, requestId, timezone } = OpenSideChatInput.parse(input)

  const questionHash = await sha256Text(text)
  const receipt = sideChatForRequest(host.storage, requestId, threadId, questionHash)

  if (receipt === "conflict") {
    throw socketError(
      "conflict",
      "This side-chat request was already used for a different chat or question.",
    )
  }

  let sideId = receipt?.threadId ?? null

  if (sideId === null) {
    if (!summaryOf(host, threadId)) throw socketError("not_found", "No such chat")

    const now = Date.now()

    sideId = createSideChat(host.storage, {
      threadId,
      requestId,
      questionHash,
      title: sideChatTitle(text),
      now,
    })

    if (sideId === null) {
      throw socketError(
        "invalid_input",
        "Side chats fork a chat's context. Wait for its first reply.",
      )
    }

    const openedId = sideId

    // Idle cleanup and broadcasting must not block admission of the side chat's first question.
    host.waitUntil(
      Promise.resolve()
        .then(() =>
          host.schedule(new Date(now + SIDE_CHAT_IDLE_MS), "expireSideChat", {
            threadId: openedId,
          }),
        )
        .catch(() => {
          console.warn("Could not schedule side chat expiry.")
        }),
    )

    try {
      publishThreads(host)
    } catch {
      console.warn("Could not publish new side chat.")
    }
  } else if (!summaryOf(host, sideId)) {
    throw socketError("not_found", "That side chat was archived")
  }

  const clientId = `side:${sideId}`
  // The fork can survive a failed send. Resume only its first question, not a turn already admitted.
  const admitted = host.storage.sql
    .exec(
      `SELECT 1 FROM events WHERE thread_id = ? AND client_id = ?
       UNION ALL SELECT 1 FROM queued WHERE thread_id = ? AND client_id = ? LIMIT 1`,
      sideId,
      clientId,
      sideId,
      clientId,
    )
    .toArray()

  if (admitted.length === 0) {
    if (receipt?.legacy) {
      throw socketError(
        "conflict",
        "This side chat opened, but its first question was not saved. Open the side chat and send it there.",
      )
    }

    const sendInput: SendInput = { threadId: sideId, text, clientId }

    if (timezone) sendInput.timezone = timezone

    await send(host, sendInput, "composer")
  }

  const created = summaryOf(host, sideId)

  if (!created) throw socketError("not_found", "The side chat was not created")

  return created
}

/**
 * "Bring back": a short summary of what the side chat found since it forked (or since it last
 * brought something back) becomes a `note` in its parent chat, which the bot reads on its next
 * turn. Refused while the side chat is still answering or has nothing new.
 */
export async function bringBack(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)
  const side = sideChatOf(host.storage, threadId)

  if (!side) throw socketError("not_found", "This is not a side chat")

  if (openTurnOf(host.storage, threadId)) {
    throw socketError("busy", "Wait for the side chat's reply to finish")
  }

  const parent = summaryOf(host, side.parent_thread_id)

  if (!parent) throw socketError("not_found", "The chat this side chat came from is gone")

  const { messages: fresh, through } = bringBackSource(host.storage, side)

  if (!fresh.some((message) => message.role === "assistant")) {
    throw socketError("invalid_input", "Nothing new to bring back yet")
  }

  const raw = await workersAiText(
    { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
    bringBackPrompt(parent.title ?? "New chat", fresh),
    { purpose: "side-chat-note", maxOutputTokens: 400 },
  ).catch((cause: unknown) => {
    throw socketError("engine_failed", errorMessage(cause, "Could not summarize the side chat"))
  })

  const text = cleanNote(raw)

  if (!text) throw socketError("engine_failed", "The summary came back empty. Try again.")

  // A note joins the parent's newest turn, running or not: the turn after it reads it as new.
  const turnId = lastTurnOf(host.storage, side.parent_thread_id)

  if (turnId === null) throw socketError("not_found", "The chat this side chat came from is empty")

  const title = summaryOf(host, threadId)?.title ?? "Side chat"

  if (!bringBackSourceCurrent(host.storage, side)) {
    throw socketError("invalid_input", "The side chat changed before its note was ready")
  }

  append(
    host,
    side.parent_thread_id,
    turnId,
    { type: "note", text, from: { threadId, title: title.slice(0, 200) } },
    (storage) => {
      markBroughtBack(storage, threadId, through)
    },
  )
}

/** Scheduled: archives a side chat idle for a day, or looks again when it would next be. */
export async function expireSideChat(host: BotHost, payload: { threadId: number }): Promise<void> {
  const thread = summaryOf(host, payload.threadId)

  if (!thread || !sideChatOf(host.storage, payload.threadId)) return

  const expiry = sideChatExpiry({
    lastAt: thread.lastAt,
    now: Date.now(),
    running: openTurnOf(host.storage, payload.threadId) !== null,
  })

  if (!expiry.archive) {
    await host.schedule(new Date(expiry.checkAt), "expireSideChat", payload)

    return
  }

  archiveThread(host.storage, payload.threadId)
  publishThreads(host)
}

/**
 * What a turn's engine is told about side chats: a side chat's brief, or the notes brought back
 * into this chat (`notes`, for API engines' instructions). A CLI keeps its session, so it gets
 * `fresh` (arrived since the chat's previous turn read it) with the message and `earlier` in the
 * handoff of a new session.
 */
export function sideChatContext(
  host: BotHost,
  threadId: number,
  turnId: number,
): { brief: string; notes: string; fresh: string; earlier: string } {
  const side = sideChatOf(host.storage, threadId)
  const parentTitle = side ? (summaryOf(host, side.parent_thread_id)?.title ?? "New chat") : ""
  const notes = notesOf(host.storage, threadId)
  const recent = freshNotes(notes, turnBefore(host.storage, threadId, turnId))

  return {
    brief: side ? sideChatBrief(parentTitle) : "",
    notes: notesSection(notes),
    fresh: notesSection(recent),
    earlier: notesSection(notes.filter((note) => !recent.includes(note))),
  }
}

/** Where a key is kept for the cache of one chat's suggestion. */
const nextPromptKey = (threadId: number) => `next-prompt:${threadId}`

/**
 * The composer's suggested next prompt after `turnId`, written once per turn and kept: by the
 * bot's own model on the user's key, or Workers AI for CLI and Workers AI bots (`nextPromptSource`).
 * Null text when the turn is not the chat's newest finished one, or nothing fits.
 */
export async function nextPrompt(host: BotHost, input: NextPromptInput): Promise<NextPrompt> {
  const { threadId, turnId } = NextPromptInput.parse(input)
  const none: NextPrompt = { turnId, text: null }

  if (!threadExists(host.storage, threadId)) throw socketError("not_found", "No such chat")

  const isCurrentFinishedTurn = () =>
    lastTurnOf(host.storage, threadId) === turnId && !openTurnOf(host.storage, threadId)
  const cached = NextPrompt.safeParse(await host.storage.get(nextPromptKey(threadId)))

  if (!isCurrentFinishedTurn()) return none

  if (cached.success && cached.data.turnId === turnId) return cached.data

  const prompt = nextPromptPrompt(threadMessages(host.storage, threadId))

  if (!prompt) return none

  // The failure text comes from the provider, so it is not logged: the suggestion is optional.
  const text = await suggest(host, threadId, prompt).catch(() => null)

  if (!isCurrentFinishedTurn()) return none

  const result: NextPrompt = { turnId, text }

  // Only a suggestion is kept: an empty answer or a failed call is asked again next time.
  if (text !== null) await host.storage.put(nextPromptKey(threadId), result)

  return result
}

/** One suggestion from the bot's model or Workers AI; null when the bot's engine has no key. */
async function suggest(host: BotHost, threadId: number, prompt: string): Promise<string | null> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return null

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const bot = await hub.getBot(owner.botId)
  const profile = bot ? engineById(bot.engineId) : undefined

  if (!bot || !profile) return null

  const credential =
    profile.protocol === "ai-sdk" && profile.keyProvider
      ? await hub.engineKey(profile.keyProvider)
      : null

  const source: NextPromptSource = nextPromptSource({
    protocol: profile.protocol,
    keyProvider: profile.keyProvider,
    hasKey: credential !== null,
  })

  if (source === null) return null

  const deps = { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID }
  const sessionId =
    profile.keyProvider === "opencode-go" || profile.keyProvider === "opencode-zen"
      ? await sha256Text(`${host.name}:${threadId}`)
      : undefined

  const raw = await generateNextPrompt(
    deps,
    prompt,
    source === "bot" && credential
      ? {
          profile,
          model: bot.backgroundModel ?? bot.model,
          ...credential,
          sessionId,
        }
      : null,
  )

  // Scrub a reflected key before shortening the suggestion, which could split the match.
  const text = credential ? new SecretRedactor([credential.apiKey]).text(raw) : raw

  return cleanNextPrompt(text)
}
