import type { Bot } from "@vex/core/bots/schema"
import { DEFAULT_ENGINE, engineById, engineDefaultModel } from "@vex/core/engines/catalog"
import type { Room } from "@vex/core/rooms/schema"
import { describeSchedule } from "@vex/core/routines/schedule"
import type { Routine, RoutineRun } from "@vex/core/routines/schema"
import type { Skill } from "@vex/core/skills/schema"

/** Everything Vector's notes are built from, gathered once per turn. Pure: no I/O here. */
export interface Setup {
  /** The user's bots, Vector left out. */
  bots: readonly Bot[]
  routines: ReadonlyMap<number, readonly Routine[]>
  /** When anything last happened in each bot's chats (epoch ms); null when never. */
  lastActive: ReadonlyMap<number, number | null>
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

/** Workers AI model Vector's plans use when the user has no other engine. */
const FREE_MODEL = "@cf/openai/gpt-oss-120b"

/** The engine and model a new bot starts on. */
export interface PlannedEngine {
  engineId: string
  model: string
}

/**
 * The engine and model a new bot starts on: the asked engine if it exists (with the usual bot's
 * model when it is the same engine), else the user's usual one, else free Workers AI. Shared by
 * `bot_create` and its plan card, so the card shows what will happen.
 */
export function planEngine(
  bots: readonly Bot[],
  engine?: string,
  model?: string,
  customModel?: string | null,
): PlannedEngine {
  const asked = engine ? engineById(engine) : undefined
  const usual = usualEngine(bots)

  if (asked) {
    return {
      engineId: asked.id,
      model:
        model ??
        (usual?.engineId === asked.id
          ? usual.model
          : engineDefaultModel(asked, customModel ?? null)),
    }
  }

  if (usual) return { engineId: usual.engineId, model: model ?? usual.model }

  return { engineId: DEFAULT_ENGINE.id, model: model ?? FREE_MODEL }
}

const skillNames = (bot: Bot, skills: readonly Skill[]) =>
  skills.flatMap((skill) => (skill.global || bot.skillIds.includes(skill.id) ? [skill.name] : []))

const serviceNames = (bot: Bot, setup: Setup) =>
  setup.services.flatMap((service) => (bot.mcpServerIds.includes(service.id) ? [service.name] : []))

const list = (items: readonly string[]) => (items.length > 0 ? items.join(", ") : "none")

/**
 * The short [Setup] note appended to each user message Vector answers: one line per bot and the
 * facts Vector checks before acting. Kept small; `overviewText` has the full detail.
 */
export function setupNote(setup: Setup): string {
  const usual = usualEngine(setup.bots)

  const bots = setup.bots.map((bot) => {
    const routines = setup.routines.get(bot.id) ?? []
    const running = routines.filter((routine) => !routine.paused).length
    const last = setup.lastActive.get(bot.id)

    return `- ${bot.name}: ${engineName(bot.engineId)} (${bot.model}); last active ${last ? new Date(last).toISOString().slice(0, 10) : "never"}; skills ${list(skillNames(bot, setup.skills))}; services ${list(serviceNames(bot, setup))}; routines ${routines.length} (${running} on)`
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
    `Last active: ${setup.lastActive.get(bot.id) ? new Date(setup.lastActive.get(bot.id) ?? 0).toISOString().slice(0, 10) : "never"}`,
    `Skills: ${list(skillNames(bot, setup.skills))}`,
    `Services: ${list(serviceNames(bot, setup))}`,
    `Starter prompts: ${list(bot.starterPrompts)}`,
    `Role:\n${bot.role || "(none)"}`,
    `Routines:${routines.length > 0 ? `\n${routines.join("\n")}` : " none"}`,
  ].join("\n")
}

/** What a BotAgent reports for diagnosis: routines with recent runs, errors, active limits. */
export interface BotDiagnostics {
  routines: (Routine & { runs: readonly RoutineRun[] })[]
  errors: { at: number; chat: string; message: string }[]
  limits: { chat: string; engine: string; resetsAt: number }[]
}

/** A local runner, as far as diagnosis cares. */
export interface RunnerState {
  id: string
  name: string
  online: boolean
  /** Too old a runner for this Vex: its turns fail until it is updated. */
  outdated: boolean
}

/** How diagnosis names a runner's state. */
function runnerStatus(runner: RunnerState): string {
  if (runner.outdated) return "OUTDATED: update it with git pull && bun install, then restart it"

  return runner.online ? "online" : "OFFLINE"
}

const when = (at: number) => new Date(at).toISOString().replace("T", " ").slice(0, 16)

/**
 * `bot_diagnose`'s report: each check in order (routines, failed runs, usage
 * limits, services, runner), with what it found. Pure.
 */
export function diagnosisText(
  bot: Bot,
  facts: BotDiagnostics,
  setup: Setup,
  runners: readonly RunnerState[],
): string {
  const routines = facts.routines.map((routine) => {
    const state = routine.paused
      ? `PAUSED${routine.pausedReason ? ` (${routine.pausedReason})` : " by the user"}`
      : `on, next ${routine.nextAt ? when(routine.nextAt) : "not scheduled"} UTC`

    const runs = routine.runs
      .map((run) => `${when(run.at)} ${run.outcome}${run.note ? `: ${run.note}` : ""}`)
      .join("; ")

    return `- ${routine.name}: ${describeSchedule(routine.schedule)} ${routine.timezone}; ${state}. Recent runs: ${runs || "none"}`
  })

  const services = bot.mcpServerIds.map((id) => {
    const service = setup.services.find((candidate) => candidate.id === id)

    return service ? `${service.name}: ${service.state}` : `${id}: disconnected`
  })

  const runner = bot.runnerId ? runners.find((candidate) => candidate.id === bot.runnerId) : null

  return [
    `[Diagnosis of ${bot.name} · information]`,
    `Runs on: ${engineName(bot.engineId)} (${bot.model})${bot.runnerId ? `, on the local runner ${runner ? `${runner.name} (${runnerStatus(runner)})` : "that no longer exists"}` : ""}`,
    `Routines:${routines.length > 0 ? `\n${routines.join("\n")}` : " none"}`,
    `Recent errors: ${facts.errors.map((error) => `${when(error.at)} in "${error.chat}": ${error.message}`).join("; ") || "none"}`,
    `Usage limits in force: ${facts.limits.map((limit) => `${limit.engine} in "${limit.chat}" until ${when(limit.resetsAt)} UTC`).join("; ") || "none"}`,
    `Services: ${services.join(", ") || "none"}`,
  ].join("\n")
}
