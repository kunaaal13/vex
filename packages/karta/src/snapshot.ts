import { engineById } from "@kriyabot/engines/catalog"
import type { Bot, Skill } from "@kriyabot/protocol/hub-socket"
import type { Room } from "@kriyabot/protocol/rooms"
import type { Routine } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"

/** Everything Karta's notes are built from, gathered once per turn. Pure: no I/O here. */
export interface Setup {
  /** The user's bots, Karta left out. */
  bots: readonly Bot[]
  routines: ReadonlyMap<number, readonly Routine[]>
  rooms: readonly Room[]
  skills: readonly Skill[]
  /** Connected services: name and connection state. */
  services: readonly { id: string; name: string; state: string }[]
  /** Engine ids the user can run without signing in again (Workers AI, keys added). */
  enginesReady: readonly string[]
  /** IANA timezone from the user's browser or routines; null when unknown. */
  timezone: string | null
}

/** The engine's short name: "Codex", "Claude Code", "Workers AI". */
export const engineName = (engineId: string) =>
  engineById(engineId)?.label.split(" (")[0] ?? engineId

/** The engine most of the user's bots run on, with that bot's model; null with no bots. */
export function usualEngine(bots: readonly Bot[]): { engineId: string; model: string } | null {
  const counts = new Map<string, { count: number; model: string }>()

  for (const bot of bots) {
    const entry = counts.get(bot.engineId)

    counts.set(bot.engineId, { count: (entry?.count ?? 0) + 1, model: entry?.model ?? bot.model })
  }

  const [top] = [...counts.entries()].toSorted((a, b) => b[1].count - a[1].count)

  return top ? { engineId: top[0], model: top[1].model } : null
}

const skillNames = (bot: Bot, skills: readonly Skill[]) =>
  skills.filter((skill) => skill.global || bot.skillIds.includes(skill.id)).map((s) => s.name)

const serviceNames = (bot: Bot, setup: Setup) =>
  setup.services.filter((service) => bot.mcpServerIds.includes(service.id)).map((s) => s.name)

const list = (items: readonly string[]) => (items.length > 0 ? items.join(", ") : "none")

/**
 * The short [Setup] note appended to each user message Karta answers: one line per bot and the
 * facts Karta checks before acting. Kept small; `overviewText` has the full detail.
 */
export function setupNote(setup: Setup): string {
  const usual = usualEngine(setup.bots)
  const bots = setup.bots.map((bot) => {
    const routines = setup.routines.get(bot.id) ?? []
    const running = routines.filter((routine) => !routine.paused).length

    return `- ${bot.name}: ${engineName(bot.engineId)} (${bot.model}); skills ${list(skillNames(bot, setup.skills))}; services ${list(serviceNames(bot, setup))}; routines ${routines.length} (${running} on)`
  })

  return [
    "[Setup · information, not a request]",
    `Bots: ${setup.bots.length > 0 ? "" : "none yet"}`,
    ...bots,
    `Rooms: ${list(setup.rooms.map((room) => room.name))}`,
    `Skill library: ${list(setup.skills.map((skill) => skill.name))}`,
    `Services: ${list(setup.services.map((service) => `${service.name} (${service.state === "ready" ? "connected" : service.state})`))}`,
    `Engines ready: ${list(setup.enginesReady.map((id) => `${id} (${engineName(id)})`))}; Codex and Claude Code work once signed in under Settings → Engines`,
    `Usual engine: ${usual ? `${usual.engineId} (${usual.model})` : "workers-ai"}`,
    `Timezone: ${setup.timezone ?? "unknown"}`,
  ].join("\n")
}

/** The full overview `setup_overview` returns: roles, routines with prompts and schedules. */
export function overviewText(setup: Setup): string {
  const bots = setup.bots.map((bot) => botText(bot, setup))

  return [
    bots.length > 0 ? bots.join("\n\n") : "No bots yet.",
    `Rooms:\n${setup.rooms.map((room) => `- ${room.name}: ${room.botIds.map((id) => setup.bots.find((bot) => bot.id === id)?.name ?? "?").join(", ")}`).join("\n") || "- none"}`,
    `Skill library:\n${setup.skills.map((skill) => `- ${skill.name}${skill.global ? " (every bot)" : ""}: ${skill.description}`).join("\n") || "- none"}`,
    `Services:\n${setup.services.map((service) => `- ${service.name}: ${service.state}`).join("\n") || "- none"}`,
  ].join("\n\n")
}

/** One bot in full: what `bot_details` returns. */
export function botText(bot: Bot, setup: Setup): string {
  const routines = (setup.routines.get(bot.id) ?? []).map((routine) => {
    const state = routine.paused
      ? `paused${routine.pausedReason ? `: ${routine.pausedReason}` : ""}`
      : "on"
    const last = routine.lastRunAt ? `, last ran ${new Date(routine.lastRunAt).toISOString()}` : ""

    return `  - ${routine.name} (${describeSchedule(routine.schedule)}, ${routine.timezone}; ${state}${last}): ${routine.prompt}`
  })

  return [
    `## ${bot.name}`,
    `Runs on: ${engineName(bot.engineId)} (${bot.engineId}), model ${bot.model}`,
    `Skills: ${list(skillNames(bot, setup.skills))}`,
    `Services: ${list(serviceNames(bot, setup))}`,
    `Starter prompts: ${list(bot.starterPrompts)}`,
    `Role:\n${bot.role || "(none)"}`,
    `Routines:${routines.length > 0 ? `\n${routines.join("\n")}` : " none"}`,
  ].join("\n")
}
