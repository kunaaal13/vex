import type { Bot, UpdateBotInput } from "@vex/core/protocol/hub-socket"
import { isUndefined } from "@vex/core/shared/guards"

/** One named sub-group of the sidebar's Bots list. */
export interface RosterSection {
  name: string
  bots: Bot[]
}

/**
 * The sidebar's Bots list in display order: pinned bots, the main list, sections by name, then
 * the hidden ones. Within a group, oldest first. Hidden beats pinned, and pinned beats a section.
 */
export interface BotRoster {
  pinned: Bot[]
  main: Bot[]
  sections: RosterSection[]
  hidden: Bot[]
}

/** What the sidebar's context menu changes on a bot. */
export type RosterPatch = Pick<
  UpdateBotInput,
  "botId" | "name" | "pinned" | "hidden" | "muted" | "paused" | "section"
>

/** Section names in sidebar order: by name, ignoring case and accents. */
function bySectionName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: "base" })
}

/** Groups the user's bots (Vector excluded) for the sidebar. */
export function botRoster(bots: readonly Bot[]): BotRoster {
  const roster: BotRoster = { pinned: [], main: [], sections: [], hidden: [] }
  const sections = new Map<string, Bot[]>()
  const ordered = bots.toSorted((a, b) => a.createdAt - b.createdAt || a.id - b.id)

  for (const bot of ordered) {
    if (bot.kind === "vector") continue

    if (bot.hidden) {
      roster.hidden.push(bot)
      continue
    }

    if (bot.pinned) {
      roster.pinned.push(bot)
      continue
    }

    if (bot.section === null) {
      roster.main.push(bot)
      continue
    }

    const members = sections.get(bot.section) ?? []

    members.push(bot)
    sections.set(bot.section, members)
  }

  for (const name of [...sections.keys()].toSorted(bySectionName)) {
    roster.sections.push({ name, bots: sections.get(name) ?? [] })
  }

  return roster
}

/** Every section name in use (hidden and pinned bots' too), sorted, for "Move to section". */
export function sectionNames(bots: readonly Bot[]): string[] {
  const names = new Set<string>()

  for (const bot of bots) {
    if (bot.kind === "bot" && bot.section !== null) names.add(bot.section)
  }

  return [...names].toSorted(bySectionName)
}

/** The bots ⌘1…⌘9 reach, in sidebar order: folded sections and the Hidden row are skipped. */
export function jumpOrder(roster: BotRoster, folded: ReadonlySet<string>): Bot[] {
  const open = roster.sections.flatMap((section) => (folded.has(section.name) ? [] : section.bots))

  return [...roster.pinned, ...roster.main, ...open]
}

/** The keys ⌘1…⌘9 use. */
export const JUMP_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const

/** `"1"` → 0 … `"9"` → 8: the jump order index a digit key opens; null for any other key. */
export function jumpIndex(key: string): number | null {
  const index = JUMP_KEYS.findIndex((digit) => digit === key)

  return index === -1 ? null : index
}

/** A bot with a roster patch applied: the optimistic cache update before the write lands. */
export function applyRosterPatch(bot: Bot, patch: RosterPatch): Bot {
  return {
    ...bot,
    name: patch.name ?? bot.name,
    pinned: patch.pinned ?? bot.pinned,
    hidden: patch.hidden ?? bot.hidden,
    muted: patch.muted ?? bot.muted,
    paused: patch.paused ?? bot.paused,
    section: isUndefined(patch.section) ? bot.section : patch.section,
  }
}
