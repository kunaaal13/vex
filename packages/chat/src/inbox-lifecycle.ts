import type { InboxAction, InboxEntry, InboxItem, InboxThreadState } from "@kriyabot/protocol/inbox"
import { isDefined } from "@kriyabot/shared/guards"

import { needsYou } from "./inbox"

/** What the user did with chats in the inbox (pin, snooze, done) and how that shapes it. Pure. */

/**
 * How long a chat that stopped working keeps reading as working. A turn can end moments before
 * the next one starts (a queued message, a routine step); holding it this long stops the row
 * flickering from Working to New reply and back.
 */
export const WORKING_GRACE_MS = 1500

/** The key one chat's inbox state is stored and looked up under, across all bots. */
export const inboxThreadKey = (botId: number, threadId: number): string => `${botId}:${threadId}`

const keyOf = (item: InboxItem) => inboxThreadKey(item.botId, item.threadId)

const CLEAR: InboxThreadState = {
  pinnedAt: null,
  snoozedAt: null,
  snoozedUntil: null,
  doneAt: null,
}

const isClear = (state: InboxThreadState) =>
  [state.pinnedAt, state.snoozedAt, state.snoozedUntil, state.doneAt].every((at) => !isDefined(at))

function applyAction(base: InboxThreadState, action: InboxAction, now: number): InboxThreadState {
  if (action.type === "pin") return { ...CLEAR, pinnedAt: now }

  if (action.type === "unpin") return { ...base, pinnedAt: null }

  if (action.type === "snooze")
    return { ...CLEAR, snoozedAt: now, snoozedUntil: action.until, doneAt: base.doneAt }

  return { ...CLEAR, doneAt: now }
}

/**
 * A chat's inbox state after `action` at `now`; null when nothing is left set. Pinning clears a
 * snooze and done; snoozing or marking done unpins.
 */
export function nextInboxThreadState(
  previous: InboxThreadState | null,
  action: InboxAction,
  now: number,
): InboxThreadState | null {
  const next = applyAction(previous ?? CLEAR, action, now)

  return isClear(next) ? null : next
}

/** Whether a chat's snooze still runs at `now`, before any early wake. */
const snoozing = (state: InboxThreadState, now: number) =>
  isDefined(state.snoozedUntil) && state.snoozedUntil > now

/**
 * Snoozed chats that newly need the user: one of their items needs them (an approval card, a
 * usage limit, a paused routine) and is newer than the snooze. They come back early.
 */
export function wokenThreads(
  items: readonly InboxItem[],
  states: ReadonlyMap<string, InboxThreadState>,
  now: number,
): { botId: number; threadId: number }[] {
  const woken = items.filter((item) => {
    const state = states.get(keyOf(item))

    return (
      isDefined(state) &&
      snoozing(state, now) &&
      needsYou(item.kind) &&
      item.at > (state.snoozedAt ?? 0)
    )
  })

  return [...new Map(woken.map((item) => [keyOf(item), item])).values()].map((item) => ({
    botId: item.botId,
    threadId: item.threadId,
  }))
}

/**
 * The inbox as the user sees it: items no newer than their chat's done mark and chats still
 * snoozed are left out (unless woken, see `wokenThreads`); pinned chats are marked.
 */
export function applyInboxStates(
  items: readonly InboxItem[],
  states: ReadonlyMap<string, InboxThreadState>,
  now: number,
): InboxEntry[] {
  const woken = new Set(
    wokenThreads(items, states, now).map((chat) => inboxThreadKey(chat.botId, chat.threadId)),
  )

  return items.flatMap((item) => {
    const key = keyOf(item)
    const state = states.get(key)

    if (!state) return [{ ...item, pinned: false }]

    const done = isDefined(state.doneAt) && item.at <= state.doneAt
    const asleep = snoozing(state, now) && !woken.has(key)

    if (done || asleep) return []

    return [{ ...item, pinned: isDefined(state.pinnedAt) }]
  })
}

const activeChats = (items: readonly InboxItem[]) =>
  new Set(
    items.flatMap((item) => (item.kind === "working" || needsYou(item.kind) ? [keyOf(item)] : [])),
  )

/**
 * Working items in `previous` whose chat, in `next`, neither works nor needs the user: hold them
 * for `WORKING_GRACE_MS` in case the chat starts working again.
 */
export function endedWork(previous: readonly InboxItem[], next: readonly InboxItem[]): InboxItem[] {
  const active = activeChats(next)

  return previous.filter((item) => item.kind === "working" && !active.has(keyOf(item)))
}

/**
 * `items` with each held working item shown in place of its chat's other items (a new reply, a
 * failure), unless that chat works or needs the user again.
 */
export function withHeldWork(items: readonly InboxItem[], held: readonly InboxItem[]): InboxItem[] {
  const active = activeChats(items)
  const holding = held.filter((item) => !active.has(keyOf(item)))
  const holdKeys = new Set(holding.map(keyOf))

  return [...items.filter((item) => !holdKeys.has(keyOf(item))), ...holding]
}

/** One snooze choice in the menu. */
export interface SnoozePreset {
  id: "later" | "tomorrow" | "next-week"
  label: string
  until: number
}

const SNOOZE_HOUR = 8

/**
 * Snooze choices from `now`, in its local time zone: later today (in 3 hours), tomorrow morning
 * (8:00) and next week (Monday 8:00). Setting local dates and hours keeps them right across DST.
 */
export function snoozePresets(now: Date): SnoozePreset[] {
  const tomorrow = new Date(now)

  tomorrow.setDate(now.getDate() + 1)
  tomorrow.setHours(SNOOZE_HOUR, 0, 0, 0)

  const monday = new Date(now)

  monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7))
  monday.setHours(SNOOZE_HOUR, 0, 0, 0)

  return [
    { id: "later", label: "Later today", until: now.getTime() + 3 * 60 * 60_000 },
    { id: "tomorrow", label: "Tomorrow morning", until: tomorrow.getTime() },
    { id: "next-week", label: "Next week", until: monday.getTime() },
  ]
}
