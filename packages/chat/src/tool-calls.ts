import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import type { EventRecord } from "@kriyabot/protocol/event-log"
import type { HtmlView } from "@kriyabot/protocol/html-view"
import type { JsonValue } from "@kriyabot/protocol/json"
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
  /** `input` or `output` is only a preview; the BotAgent's `toolCall` returns the whole. */
  clipped: boolean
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
        clipped,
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
    clipped: call.clipped || clipped,
  })
}

/** One line for a run of finished calls: "Used browser open, web fetch and 2 more · 1 failed". */
export function summarizeToolRun(names: readonly string[], failed: number): string {
  const unique = [...new Set(names)]
  const shown = unique.slice(0, 2).join(", ")
  const more = unique.length > 2 ? ` and ${unique.length - 2} more` : ""
  const failures = failed > 0 ? ` · ${failed} failed` : ""

  return `Used ${shown}${more} (${names.length} calls)${failures}`
}
