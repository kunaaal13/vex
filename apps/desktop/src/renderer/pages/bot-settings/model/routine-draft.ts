import type {
  LimitPolicy,
  MissedRunPolicy,
  QuietHours,
  Routine,
  RoutineSchedule,
  RoutineWatch,
  SaveRoutineInput,
} from "@kriyabot/protocol/routines"

/** A new routine's starting values: blank, or the check-in preset. */
export interface Preset {
  name?: string
  prompt?: string
  schedule?: RoutineSchedule
  quietHours?: QuietHours | null
  checkIn?: boolean
}

/** The check-in preset: a routine that speaks only when something is worth saying. */
export const CHECK_IN_PRESET: Preset = {
  name: "Check-in",
  prompt:
    "Follow up on anything open from our recent chats, and remind me of anything I said I would do.",
  schedule: { kind: "every", hours: 4 },
  quietHours: { start: "22:00", end: "08:00" },
  checkIn: true,
}

/** What the routine dialog edits: a new routine from a preset, an existing one, or nothing. */
export type Editing = { kind: "new"; preset: Preset } | { kind: "edit"; routine: Routine } | null

/** What the watch pill edits: nothing, a page, or a command (text kept per kind while switching). */
export interface WatchDraft {
  kind: "none" | "url" | "command"
  url: string
  command: string
}

/** Editable routine values, before converting watch settings and optional stop conditions. */
export interface RoutineDraft {
  name: string
  prompt: string
  schedule: RoutineSchedule
  quietHours: QuietHours | null
  checkIn: boolean
  stopWhen: string
  timezone: string
  watch: WatchDraft
  /** A run due while the bot was asleep: skipped, or run once on waking. */
  missed: MissedRunPolicy
  /** A run stopped by the engine's usage limit: run again after the reset, or skip. */
  onLimit: LimitPolicy
}

/** A fresh dialog per routine (or per new-routine kind), so its form starts from the right values. */
export function dialogKey(editing: Editing): string {
  if (editing === null) return "closed"

  if (editing.kind === "edit") return String(editing.routine.id)

  return `new-${editing.preset.checkIn ? "check-in" : "routine"}`
}

/** The form's starting values for a routine being edited, or a new one from its preset. */
export function initialDraft(editing: Editing, timezone: string): RoutineDraft {
  const current = editing?.kind === "edit" ? editing.routine : null
  const preset = editing?.kind === "new" ? editing.preset : {}

  return {
    name: current?.name ?? preset.name ?? "",
    prompt: current?.prompt ?? preset.prompt ?? "",
    schedule: current?.schedule ?? preset.schedule ?? { kind: "daily", time: "09:00" },
    quietHours: current ? current.quietHours : (preset.quietHours ?? null),
    checkIn: current?.checkIn ?? preset.checkIn ?? false,
    stopWhen: current?.stopWhen ?? "",
    timezone: current?.timezone ?? timezone,
    watch: toWatchDraft(current?.watch ?? null),
    missed: current?.missed ?? "skip",
    onLimit: current?.onLimit ?? "wait",
  }
}

/** The save command for a draft; `id` set updates that routine. */
export function toSaveInput(draft: RoutineDraft, id: number | null): SaveRoutineInput {
  const input: SaveRoutineInput = {
    ...draft,
    watch: fromWatchDraft(draft.watch),
    stopWhen: draft.stopWhen.trim() || null,
  }

  if (id !== null) input.id = id

  return input
}

/** A saved watch as the pill edits it. */
export function toWatchDraft(watch: RoutineWatch | null): WatchDraft {
  if (!watch) return { kind: "none", url: "", command: "" }

  return "url" in watch
    ? { kind: "url", url: watch.url, command: "" }
    : { kind: "command", url: "", command: watch.command }
}

/** The watch a draft describes, or null when it watches nothing (or its text is blank). */
export function fromWatchDraft(draft: WatchDraft): RoutineWatch | null {
  if (draft.kind === "url" && draft.url.trim()) return { url: draft.url.trim() }

  if (draft.kind === "command" && draft.command.trim()) return { command: draft.command.trim() }

  return null
}

/** "example.com" or "`git log -1`": a watch in a few characters. */
export function watchLabel(watch: RoutineWatch): string {
  if ("command" in watch) return `\`${watch.command.slice(0, 40)}\``

  try {
    return new URL(watch.url).host
  } catch {
    return watch.url
  }
}

/** "Tomorrow 09:00", "Mon 08:00": when the next run is, in the viewer's own time. */
export function whenNext(at: number | null): string {
  if (at === null) return "Paused"

  return new Date(at).toLocaleString(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}
