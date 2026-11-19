import type { HtmlView } from "@vex/core/attachments/html-view-schema"
import type { AttachmentRef } from "@vex/core/attachments/schema"
import type { EventRecord } from "@vex/core/chat/events"
import type {
  QuickReplies,
  Reaction,
  ShowBlocks,
  SkillSuggestion,
} from "@vex/core/chat/reply-blocks"
import type { FileDiff, RoleChange, ToolKind } from "@vex/core/engines/events"
import { isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"

import type { ApprovalCard } from "./cards"
import { formatDuration } from "./turn-times"

/** How much of a call's input and output its opened chip shows (`toolCall` returns this much). */
export const DETAIL_CHARS = 20_000

/** A call's input or output as text: strings as they are, anything else as indented JSON. */
export function toolText(value: JsonValue): string {
  return isString(value) ? value : (JSON.stringify(value ?? {}, null, 2) ?? "")
}

/** `text` cut to `max` characters, with an ellipsis when it was longer. */
export function capText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** A call's input or output as its details view shows it: text, capped at `DETAIL_CHARS`. */
export function toolDetailText(value: JsonValue): string {
  return capText(toolText(value), DETAIL_CHARS)
}

/** A tool chip in the chat: the projection of `tool_start` and `tool_end`. Browser-side only. */
export interface ToolCallView {
  callId: string
  threadId: number
  turnId: number
  name: string
  status: "running" | "ok" | "failed"
  firstSeq: number
  /** The call's arguments and result, capped, for its expandable details. */
  input: string
  output: string | null
  /** Files the call shared with the user, shown as download chips. */
  files: AttachmentRef[]
  /** The view the call rendered (`render_html`), shown sandboxed under it. */
  view: HtmlView | null
  /** The blocks the call drew (`show`), shown under it. */
  blocks: ShowBlocks | null
  /** Replies the user can tap (`suggest_replies`), shown under a cleanly finished latest turn. */
  replies: QuickReplies | null
  /** A workflow the bot suggested keeping as a skill (`skill_suggest`). */
  skill: SkillSuggestion | null
  /** The emoji the call put on a user message (`react`). */
  reaction: Reaction | null
  /** A bot's instructions the call rewrote (Vector's `bot_update`), for View / Undo. */
  roleChange: RoleChange | null
  /** `input` or `output` is only a preview; the BotAgent's `toolCall` returns the whole. */
  clipped: boolean
  /** What the call does, when a CLI said (read, edit, execute…). */
  kind: ToolKind | null
  /** Files the call changes or changed, newest report first. */
  diffs: FileDiff[]
  /** When the call started and ended (null while it runs). */
  startedAt: number
  endedAt: number | null
  /** The call of the CLI subagent that made this one, which shows it as one of its steps. */
  parentCallId: string | null
  /** Set when the call started a CLI subagent: its task (empty until the CLI names it). */
  subagent: { task: string } | null
}

/**
 * Folds `tool_start`, `subagent` and `tool_end` into the chips; any other event returns `calls`
 * unchanged.
 */
export function reduceToolCalls(
  calls: readonly ToolCallView[],
  record: EventRecord,
): readonly ToolCallView[] {
  const { event } = record
  const clipped = record.clipped === true

  if (event.type === "tool_start") {
    return [
      ...calls,
      {
        callId: event.callId,
        threadId: record.threadId,
        turnId: record.turnId,
        name: event.name,
        status: "running",
        firstSeq: record.seq,
        input: toolDetailText(event.input),
        output: null,
        files: [],
        view: null,
        blocks: null,
        replies: null,
        skill: null,
        reaction: null,
        roleChange: null,
        clipped,
        kind: event.kind ?? null,
        diffs: event.diffs ?? [],
        startedAt: record.at,
        endedAt: null,
        parentCallId: event.parentCallId ?? null,
        subagent: null,
      },
    ]
  }

  if (event.type !== "tool_end" && event.type !== "subagent") return calls

  // The call is almost always among the newest, so look from the end.
  const index = calls.findLastIndex((call) => call.callId === event.callId)
  const call = calls[index]

  if (!call) return calls

  if (event.type === "subagent")
    return calls.with(index, { ...call, subagent: { task: event.task } })

  return calls.with(index, {
    ...call,
    status: event.ok ? "ok" : "failed",
    output: toolDetailText(event.output),
    files: event.files ?? [],
    view: event.view ?? null,
    blocks: event.blocks ?? null,
    replies: event.replies ?? null,
    skill: event.skill ?? null,
    reaction: event.reaction ?? null,
    roleChange: event.roleChange ?? null,
    clipped: call.clipped || clipped,
    diffs: event.diffs ?? call.diffs,
    endedAt: record.at,
  })
}

/** The bot's reaction on each user message, by the message's seq; a later `react` replaces one. */
export function reactionsBySeq(calls: readonly ToolCallView[]): ReadonlyMap<number, string> {
  const reactions = new Map<number, string>()

  for (const call of calls) {
    if (call.reaction) reactions.set(call.reaction.seq, call.reaction.emoji)
  }

  return reactions
}

/**
 * Calls as the chat lists them: `top` are the calls shown in the timeline; `steps` holds, by a
 * subagent call's id, the calls its subagent made, in order. A step whose subagent call is not
 * among `calls` (an older page) stays in `top`.
 */
export function nestSubagentSteps(calls: readonly ToolCallView[]): {
  top: ToolCallView[]
  steps: ReadonlyMap<string, readonly ToolCallView[]>
} {
  const ids = new Set(calls.map((call) => call.callId))
  const top: ToolCallView[] = []
  const steps = new Map<string, ToolCallView[]>()

  for (const call of calls) {
    const parent = call.parentCallId

    if (parent === null || parent === call.callId || !ids.has(parent)) {
      top.push(call)

      continue
    }

    const list = steps.get(parent)

    if (list) list.push(call)
    else steps.set(parent, [call])
  }

  return { top, steps }
}

/**
 * Cards as the chat lists them: `top` are the cards shown in the timeline; `inside` holds, by a
 * subagent call's id, the cards its subagent's steps asked. A card names that call
 * (`parentCallId`); an older one is found through the step it asked for, whose call id is the
 * card's id. A card whose subagent call is not among `calls` stays in `top`.
 */
export function nestSubagentCards(
  cards: readonly ApprovalCard[],
  calls: readonly ToolCallView[],
): { top: ApprovalCard[]; inside: ReadonlyMap<string, readonly ApprovalCard[]> } {
  const parents = new Map(calls.map((call) => [call.callId, call.parentCallId]))
  const top: ApprovalCard[] = []
  const inside = new Map<string, ApprovalCard[]>()

  for (const card of cards) {
    const parent = card.parentCallId ?? parents.get(card.id) ?? null

    if (parent === null || !parents.has(parent)) {
      top.push(card)

      continue
    }

    const list = inside.get(parent)

    if (list) list.push(card)
    else inside.set(parent, [card])
  }

  return { top, inside }
}

/** One line inside a subagent's row: one of its steps, or a card one of them asked. */
export type SubagentRowItem =
  | { kind: "step"; call: ToolCallView }
  | { kind: "card"; card: ApprovalCard }

/**
 * A subagent row's lines in order: its steps, each card right under the step it asked for (same
 * id), and a card with no such step where it opened.
 */
export function subagentRowItems(
  steps: readonly ToolCallView[],
  cards: readonly ApprovalCard[],
): SubagentRowItem[] {
  const byStep = new Map<string, ApprovalCard[]>()
  const loose: ApprovalCard[] = []
  const ids = new Set(steps.map((step) => step.callId))

  for (const card of cards) {
    const list = byStep.get(card.id)

    if (!ids.has(card.id)) loose.push(card)
    else if (list) list.push(card)
    else byStep.set(card.id, [card])
  }

  const placed = steps.flatMap((step) => [
    { seq: step.firstSeq, item: { kind: "step" as const, call: step } },
    ...(byStep.get(step.callId) ?? []).map((card) => ({
      seq: step.firstSeq,
      item: { kind: "card" as const, card },
    })),
  ])

  const items = [
    ...placed,
    ...loose.map((card) => ({ seq: card.openedSeq, item: { kind: "card" as const, card } })),
  ]

  // A stable sort keeps each card right after its step, which shares its seq.
  return items.toSorted((a, b) => a.seq - b.seq).map((entry) => entry.item)
}

/**
 * Whether a card waits inside the subagent row of `callId`: one of its own, or one inside a
 * subagent one of its steps started. The row stays open while one does.
 */
export function subagentWaits(
  callId: string,
  steps: ReadonlyMap<string, readonly ToolCallView[]>,
  cards: ReadonlyMap<string, readonly ApprovalCard[]>,
): boolean {
  if ((cards.get(callId) ?? []).some((card) => card.state === "open")) return true

  return (steps.get(callId) ?? []).some(
    (step) => step.subagent !== null && subagentWaits(step.callId, steps, cards),
  )
}

/** Claude Code's own bookkeeping tags inside a subagent's report, never meant for a person. */
const CLI_META_TAG = /<(tools-used-before-summary|system-reminder)>[\s\S]*?<\/\1>/g

/** A subagent's report as the user should read it: the CLI's bookkeeping tags taken out. */
export function subagentReport(output: string): string {
  return output.replace(CLI_META_TAG, "").trim()
}

/**
 * A subagent call's status line: "Running · 4 steps", "Done in 1m 12s · 4 steps", "Failed after
 * 20s". The step count is left out while there are none (Codex reports no steps).
 */
export function subagentStatus(call: ToolCallView, steps: number): string {
  const noun = steps === 1 ? "step" : "steps"
  const counted = steps > 0 ? ` · ${steps} ${noun}` : ""

  if (call.status === "running" || call.endedAt === null) return `Running${counted}`

  const took = formatDuration(call.endedAt - call.startedAt)

  return call.status === "ok" ? `Done in ${took}${counted}` : `Failed after ${took}${counted}`
}

/** What a call did, as a run's summary groups it. */
export type Activity = "read" | "edit" | "run" | "search" | "fetch" | "browse" | "other"

/** A CLI's tool kinds, as activities. */
const ACTIVITY_OF_KIND: Readonly<Record<ToolKind, Activity>> = {
  read: "read",
  edit: "edit",
  delete: "edit",
  move: "edit",
  search: "search",
  execute: "run",
  fetch: "fetch",
  think: "other",
  switch_mode: "other",
  other: "other",
}

/** Built-in tools that read as one of the activities (the rest are "other"). */
const BUILTIN_ACTIVITY: Readonly<Record<string, Activity>> = {
  web_search: "search",
  web_fetch: "fetch",
  url_check: "fetch",
  memory_read: "read",
  skill_read: "read",
  history_read: "read",
  memory_search: "search",
  history_search: "search",
}

/** What one call did. CLI calls by their kind; built-ins by name; the rest are "other". */
export function activityOf(call: Pick<ToolCallView, "kind" | "name">): Activity {
  if (call.kind) return ACTIVITY_OF_KIND[call.kind]

  if (call.name.startsWith("browser_")) return "browse"

  return BUILTIN_ACTIVITY[call.name] ?? "other"
}

/** One activity's words, given how many: "read 2 files", "ran 1 command". */
const PHRASES: Readonly<Record<Exclude<Activity, "other">, (count: number) => string>> = {
  read: (count) => `read ${count} ${count === 1 ? "file" : "files"}`,
  edit: (count) => `edited ${count} ${count === 1 ? "file" : "files"}`,
  run: (count) => `ran ${count} ${count === 1 ? "command" : "commands"}`,
  search: (count) => `searched ${count} ${count === 1 ? "time" : "times"}`,
  fetch: (count) => `fetched ${count} ${count === 1 ? "page" : "pages"}`,
  browse: (count) => `used the browser ${count === 1 ? "once" : `${count} times`}`,
}

/** The gate's own instruction to the model when it paused to ask; a person reads it as "needs you". */
const ASK_PREFIX = "PAUSE AND ASK THE USER FIRST:"

/**
 * Why a failed call failed, in one short line a person can read: the tool's own first line with the
 * gate's "Blocked:" label removed, or null when it reported nothing readable. Machine output (a
 * JSON blob) is never shown as a reason. Pure.
 */
export function failureReason(output: string | null): string | null {
  const first = (output ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean)

  if (!first) return null

  if (first.startsWith(ASK_PREFIX)) return "needs your approval"

  const text = first
    .replace(/^Blocked:\s*/iu, "")
    .replaceAll(/\s+/gu, " ")
    .trim()

  if (!text || text.startsWith("{") || text.startsWith("[")) return null

  return capText(text, 90)
}

/**
 * One line for a run of finished calls, in the order the work happened: "Read 2 files, ran 3
 * commands · 1 failed: the file is gone". Edits count distinct files changed; other tools are named
 * by `label`. A failure always carries its reason, so "failed" is never the whole story. Pure.
 */
export function summarizeActivity(
  calls: readonly (Pick<ToolCallView, "kind" | "name" | "status" | "diffs"> & {
    output?: string | null
  })[],
  label: (name: string) => string,
): string {
  const counts = new Map<Activity, number>()
  const others: string[] = []
  const edited = new Set<string>()

  for (const call of calls) {
    const activity = activityOf(call)

    counts.set(activity, (counts.get(activity) ?? 0) + 1)

    if (activity === "other") others.push(label(call.name))

    // Edits count the files changed, once each, however many times they were touched.
    for (const diff of activity === "edit" ? call.diffs : []) edited.add(diff.path)
  }

  if (edited.size > 0) counts.set("edit", edited.size)

  const parts = [...counts.keys()].map((activity) => {
    if (activity !== "other") return PHRASES[activity](counts.get(activity) ?? 0)

    const unique = [...new Set(others)]

    return unique.length === 1 ? `used ${unique[0]}` : `used ${unique.length} tools`
  })

  const text = parts.join(", ")
  const failed = calls.find((call) => call.status === "failed")
  const count = calls.filter((call) => call.status === "failed").length
  const reason = failed ? failureReason(failed.output ?? null) : null
  const failures = count > 0 ? ` · ${count} failed${reason ? `: ${reason}` : ""}` : ""

  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${failures}`
}

/** A path's last segment. */
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/**
 * An edit's line from the files it changed ("Created notes.md", "Edited a.ts", "Edited 3 files"),
 * or null when it reported none and its own title has to do. Pure.
 */
export function editLabel(diffs: readonly FileDiff[]): string | null {
  const paths = new Set(diffs.map((diff) => diff.path))
  const [first] = diffs

  if (!first) return null

  if (paths.size > 1) return `Edited ${paths.size} files`

  return `${first.oldText === null ? "Created" : "Edited"} ${baseName(first.path)}`
}
