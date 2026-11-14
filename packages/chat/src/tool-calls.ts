import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import type { FileDiff, ToolKind } from "@kriyabot/protocol/engine-event"
import type { EventRecord } from "@kriyabot/protocol/event-log"
import type { HtmlView } from "@kriyabot/protocol/html-view"
import type { JsonValue } from "@kriyabot/protocol/json"
import type { QuickReplies, ShowBlocks, SkillSuggestion } from "@kriyabot/protocol/reply-blocks"
import { isString } from "@kriyabot/shared/guards"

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
  /** `input` or `output` is only a preview; the BotAgent's `toolCall` returns the whole. */
  clipped: boolean
  /** What the call does, when a CLI said (read, edit, execute…). */
  kind: ToolKind | null
  /** Files the call changes or changed, newest report first. */
  diffs: FileDiff[]
}

/** Folds `tool_start` and `tool_end` into the chips; any other event returns `calls` unchanged. */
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
        clipped,
        kind: event.kind ?? null,
        diffs: event.diffs ?? [],
      },
    ]
  }

  if (event.type !== "tool_end") return calls

  // The call is almost always among the newest, so look from the end.
  const index = calls.findLastIndex((call) => call.callId === event.callId)
  const call = calls[index]

  if (!call) return calls

  return calls.with(index, {
    ...call,
    status: event.ok ? "ok" : "failed",
    output: toolDetailText(event.output),
    files: event.files ?? [],
    view: event.view ?? null,
    blocks: event.blocks ?? null,
    replies: event.replies ?? null,
    skill: event.skill ?? null,
    clipped: call.clipped || clipped,
    diffs: event.diffs ?? call.diffs,
  })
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

/**
 * One line for a run of finished calls, in the order the work happened: "Read 2 files, ran 3
 * commands · 1 failed". Edits count distinct files changed; other tools are named by `label`. Pure.
 */
export function summarizeActivity(
  calls: readonly Pick<ToolCallView, "kind" | "name" | "status" | "diffs">[],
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
  const failed = calls.filter((call) => call.status === "failed").length
  const failures = failed > 0 ? ` · ${failed} failed` : ""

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
