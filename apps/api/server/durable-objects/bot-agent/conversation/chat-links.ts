import { botAgentName, parseBotAgentName } from "@vex/core/auth/access"
import { type HealthUpdate, linkKeys, nextHealth, parseLinkUrl } from "@vex/core/chat/chat-links"
import { LinkChatInput, LinkedChat, SetAutoFixInput } from "@vex/core/chat/links-schema"
import { ThreadIdInput } from "@vex/core/chat/schema"
import type { GitResult } from "@vex/core/projects/schema"
import { socketError } from "@vex/core/protocol/socket-error"
import { planWake, wakePrompt } from "@vex/core/triggers/chat-wake"
import {
  type ItemEvent,
  LinkEventInput,
  LinkEventResult,
  parseItemEvent,
} from "@vex/core/triggers/item-events"
import { dedupeSince, DEDUPE_WINDOW_MS } from "@vex/core/triggers/webhooks"
import {
  chatLinkOf,
  deleteChatLink,
  linkHealth,
  linkWakesSince,
  recordLinkWake,
  saveChatLink,
  saveLinkHealth,
  setLinkAutoFix,
  syncChatLinkIndex,
  toChatLink,
} from "@vex/server/chat/chat-link-store"
import { openTurnOf } from "@vex/server/chat/thread-store"
import { getAgentByName } from "agents"
import { z } from "zod"

import { randomFence } from "../crypto"
import { publishQueue } from "../execution/queue-state"
import type { BotHost } from "../host"
import { botPaused } from "../paused"
import { publishThreads } from "./events"

/**
 * Chat links: a chat follows a pull request or issue (set by the user, or found from the chat's
 * branch), its tag shows the item's health, and events about it wake that chat through its queue.
 */

const HOUR_MS = 60 * 60 * 1000

/** The bot's owner and id, from its instance name. */
function ownerOf(host: BotHost) {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  return owner
}

/** Writes the chat's routing keys to the user's hub (none when it follows nothing). */
function syncLinkKeys(host: BotHost, threadId: number): Promise<void> {
  return syncChatLinkIndex(host.storage, host.state.linkIndexWrites, threadId, async () => {
    const owner = ownerOf(host)
    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

    return async (keys) => {
      await hub.setChatLinkKeys({ botId: owner.botId, threadId, keys })
    }
  })
}

/** Links a chat to the pull request or issue at a GitHub or Linear address. */
export async function linkChat(host: BotHost, input: LinkChatInput): Promise<void> {
  const { threadId, url } = LinkChatInput.parse(input)
  const parsed = parseLinkUrl(url)

  if (!parsed) {
    throw socketError(
      "invalid_input",
      "Paste a GitHub pull request or issue address, or a Linear issue address",
    )
  }

  saveChatLink(host.storage, threadId, { ...parsed, branch: null, source: "user" }, Date.now())
  await syncLinkKeys(host, threadId)
  publishThreads(host)
}

/** Stops a chat following its pull request or issue. */
export async function unlinkChat(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)

  deleteChatLink(host.storage, threadId)
  await syncLinkKeys(host, threadId)
  publishThreads(host)
}

/** Turns a linked pull request's Auto-fix CI on or off. */
export function setChatAutoFix(host: BotHost, input: SetAutoFixInput): void {
  const { threadId, on } = SetAutoFixInput.parse(input)
  const row = chatLinkOf(host.storage, threadId)

  if (row?.kind !== "github_pr") {
    throw socketError("not_found", "Link a pull request to this chat first")
  }

  setLinkAutoFix(host.storage, threadId, on)
  publishThreads(host)
}

/** Forgets an archived chat's link, so its events go elsewhere. */
export async function dropChatLink(host: BotHost, threadId: number): Promise<void> {
  if (!chatLinkOf(host.storage, threadId)) return

  deleteChatLink(host.storage, threadId)
  await syncLinkKeys(host, threadId)
}

/**
 * After a git action in a project chat: an opened pull request, or one the runner found open for
 * the chat's branch, becomes the chat's link (unless the user linked something else), and the
 * runner's view of its health is kept.
 */
export async function linkFromGit(
  host: BotHost,
  threadId: number,
  result: GitResult,
): Promise<void> {
  const pr = result.status.pullRequest
  const parsed = parseLinkUrl(pr?.url ?? result.url ?? "")

  if (parsed?.kind !== "github_pr") return

  const current = chatLinkOf(host.storage, threadId)

  if (current && current.source === "user" && current.ref !== parsed.ref) return

  if (pr && pr.state !== "open" && pr.state !== "draft" && current?.ref !== parsed.ref) return

  const now = Date.now()

  saveChatLink(
    host.storage,
    threadId,
    { ...parsed, branch: pr?.headBranch ?? result.status.branch, source: "branch" },
    now,
  )

  const saved = chatLinkOf(host.storage, threadId)

  if (saved && pr) {
    const update: HealthUpdate = { state: pr.state, title: pr.title, branch: pr.headBranch }

    if (pr.ci) update.ci = { state: pr.ci, sha: pr.headSha }

    if (pr.review) update.review = pr.review

    saveLinkHealth(host.storage, threadId, nextHealth(linkHealth(saved), update), now)
  }

  const after = chatLinkOf(host.storage, threadId)

  if (current?.ref !== parsed.ref || current.branch !== after?.branch) {
    await syncLinkKeys(host, threadId)
  }

  // A status is asked for often; the chat list goes out only when the tag changed.
  const before = current ? JSON.stringify({ ...toChatLink(current), updatedAt: 0 }) : null
  const shown = after ? JSON.stringify({ ...toChatLink(after), updatedAt: 0 }) : null

  if (before !== shown) publishThreads(host)
}

/** Whether a wake for this chat's link waits in its queue. */
function wakeWaiting(host: BotHost, threadId: number): boolean {
  const [row] = host.sql<{ waiting: number }>`SELECT EXISTS (
      SELECT 1 FROM queued WHERE thread_id = ${threadId} AND client_id LIKE ${`link:${threadId}:%`}
    ) AS waiting`

  return row?.waiting === 1
}

/** Whether anything waits in the chat's queue. */
function queueEmpty(host: BotHost, threadId: number): boolean {
  const [row] = host.sql<{ waiting: number }>`SELECT EXISTS (
      SELECT 1 FROM queued WHERE thread_id = ${threadId}) AS waiting`

  return row?.waiting !== 1
}

/**
 * One event for one of this bot's chats (from its own webhook, or DO RPC from another bot's):
 * the link's health moves, and the chat wakes when `planWake` says so. A wake joins the chat's
 * queue, so it never runs beside another turn. A chat that no longer follows the item says so and
 * rewrites its keys in the hub.
 */
export async function linkEvent(host: BotHost, input: LinkEventInput): Promise<LinkEventResult> {
  const { threadId, deliveryKey, event: json } = LinkEventInput.parse(input)
  const event = parseItemEvent(json)

  if (!event) return { matched: false, woke: false, reason: "Unreadable event" }

  const paused = await botPaused(host)
  const now = Date.now()

  host.storage.sql.exec(
    "DELETE FROM link_delivery_receipts WHERE at <= ? OR (delivery_key LIKE 'body:%' AND at <= ?)",
    now - DEDUPE_WINDOW_MS,
    dedupeSince("body:", now),
  )
  const [saved] = host.storage.sql
    .exec(
      "SELECT result FROM link_delivery_receipts WHERE thread_id = ? AND delivery_key = ? AND at > ?",
      threadId,
      deliveryKey,
      dedupeSince(deliveryKey, now),
    )
    .toArray()

  if (saved) {
    const result = LinkEventResult.parse(JSON.parse(z.string().parse(saved.result)))

    if (result.woke) host.waitUntil(host.drainQueue(threadId))

    await syncLinkKeys(host, threadId)

    return result
  }

  const row = chatLinkOf(host.storage, threadId)
  const follows = row !== null && linkKeys(row).some((key) => event.keys.includes(key))

  if (!row || !follows) {
    await syncLinkKeys(host, threadId)

    const [completed] = host.storage.sql
      .exec(
        "SELECT result FROM link_delivery_receipts WHERE thread_id = ? AND delivery_key = ? AND at > ?",
        threadId,
        deliveryKey,
        dedupeSince(deliveryKey, Date.now()),
      )
      .toArray()

    if (completed) return LinkEventResult.parse(JSON.parse(z.string().parse(completed.result)))

    const result = { matched: false, woke: false, reason: "The chat no longer follows it" }

    host.storage.sql.exec(
      "INSERT OR REPLACE INTO link_delivery_receipts (thread_id, delivery_key, at, result) VALUES (?, ?, ?, ?)",
      threadId,
      deliveryKey,
      now,
      JSON.stringify(result),
    )

    return result
  }

  const health = nextHealth(linkHealth(row), event.update)
  let woke = false
  const result = host.storage.transactionSync(() => {
    saveLinkHealth(host.storage, threadId, health, now)
    const plan = planWake(event, {
      kind: row.kind,
      state: health.state,
      wokeSha: row.woke_sha,
      autoFix: row.auto_fix === 1,
      fixAttempts: health.fixAttempts,
      wakesLastHour: linkWakesSince(host.storage, threadId, now - HOUR_MS),
      idle: !openTurnOf(host.storage, threadId) && queueEmpty(host, threadId),
      wakeWaiting: wakeWaiting(host, threadId),
      paused,
    })

    woke = plan.wake && event.wake !== null

    if (plan.wake && event.wake) {
      queueWake(
        host,
        threadId,
        `link:${threadId}:${deliveryKey}:${now}`,
        wakePrompt(event, event.wake, plan, randomFence()),
      )
      recordLinkWake(host.storage, threadId, { at: now, sha: event.wake.sha, fix: plan.fix })
    }

    const outcome: LinkEventResult =
      event.wake && woke
        ? { matched: true, woke: true, reason: event.wake.headline }
        : { matched: true, woke: false, reason: plan.wake ? "Nothing to act on" : plan.reason }

    host.storage.sql.exec(
      "INSERT OR REPLACE INTO link_delivery_receipts (thread_id, delivery_key, at, result) VALUES (?, ?, ?, ?)",
      threadId,
      deliveryKey,
      now,
      JSON.stringify(outcome),
    )

    return outcome
  })

  publishThreads(host)

  if (woke) {
    host.waitUntil(host.drainQueue(threadId))
    publishQueue(host, threadId)
  }

  if (health.branch !== row.branch) await syncLinkKeys(host, threadId)

  return result
}

/** Puts a wake at the back of the chat's queue; a repeat of the same client id is ignored. */
function queueWake(host: BotHost, threadId: number, clientId: string, text: string): void {
  // What woke the chat was sent from outside, so it informs the turn and never authorises it.
  host.sql`INSERT OR IGNORE INTO queued (thread_id, text, client_id, position, created_at, origin)
    SELECT ${threadId}, ${text}, ${clientId},
      COALESCE((SELECT MAX(position) FROM queued WHERE thread_id = ${threadId}), 0) + 1,
      ${Date.now()}, 'external'`
}

/** How routing an item event to its linked chats went, for the delivery's log line. */
export interface LinkRouting {
  /** How many chats still follow the item. */
  matched: number
  woke: number
  /** A short summary: what woke, or why nothing did. */
  reason: string
}

/**
 * Sends an item event to every chat, of any of the user's bots, that follows its item (the hub's
 * index finds them). This bot's own chats are handled here; other bots get it by DO RPC.
 */
export async function routeItemEvent(
  host: BotHost,
  event: ItemEvent,
  deliveryKey: string,
): Promise<LinkRouting> {
  const owner = ownerOf(host)
  const now = Date.now()

  host.storage.sql.exec(
    "DELETE FROM link_delivery_targets WHERE at <= ? OR (delivery_key LIKE 'body:%' AND at <= ?)",
    now - DEDUPE_WINDOW_MS,
    dedupeSince("body:", now),
  )
  const [saved] = host.storage.sql
    .exec(
      "SELECT targets FROM link_delivery_targets WHERE delivery_key = ? AND at > ?",
      deliveryKey,
      dedupeSince(deliveryKey, now),
    )
    .toArray()
  let targets: LinkedChat[]

  if (saved) {
    targets = z
      .array(LinkedChat)
      .max(256)
      .parse(JSON.parse(z.string().parse(saved.targets)))
  } else {
    const [count] = host.storage.sql
      .exec("SELECT COUNT(*) AS n FROM link_delivery_targets")
      .toArray()

    if (Number(count?.n) >= 256) throw new Error("Too many pending linked deliveries")

    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

    targets = z
      .array(LinkedChat)
      .max(256)
      .parse(await hub.linkedChats({ keys: event.keys }))
    const [current] = host.storage.sql
      .exec("SELECT COUNT(*) AS n FROM link_delivery_targets")
      .toArray()

    if (Number(current?.n) >= 256) throw new Error("Too many pending linked deliveries")

    host.storage.sql.exec(
      "INSERT OR REPLACE INTO link_delivery_targets (delivery_key, at, targets) VALUES (?, ?, ?)",
      deliveryKey,
      now,
      JSON.stringify(targets),
    )
  }

  const json = JSON.stringify(event)
  const results: LinkEventResult[] = []

  for (const target of targets) {
    const input = { threadId: target.threadId, deliveryKey, event: json }

    if (target.botId === owner.botId) {
      results.push(await linkEvent(host, input))
      continue
    }

    const bot = await getAgentByName(host.env.BOT_AGENT, botAgentName(owner.userId, target.botId))
    const result = await bot.linkEvent(input)

    results.push(result)
  }

  const matched = results.filter((result) => result.matched)
  const woke = matched.filter((result) => result.woke)
  const [first] = woke.length > 0 ? woke : matched
  const reason =
    woke.length > 1
      ? `Woke ${woke.length} linked chats: ${first?.reason ?? ""}`
      : `${event.ref}: ${first?.reason ?? "no chat follows it"}`

  return { matched: matched.length, woke: woke.length, reason: reason.slice(0, 200) }
}
