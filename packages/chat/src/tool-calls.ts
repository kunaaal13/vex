import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import type { EventRecord } from "@kriyabot/protocol/event-log"
import type { PageRef } from "@kriyabot/protocol/pages"
import { isString } from "@kriyabot/shared/guards"

/** How much of a call's input and output the browser keeps for its details view. */
const DETAIL_CHARS = 6000

const asDetail = (value: unknown): string => {
  const text = isString(value) ? value : JSON.stringify(value ?? {}, null, 2)

  return text.length > DETAIL_CHARS ? `${text.slice(0, DETAIL_CHARS)}…` : text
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
  /** Pages the call published, shown sandboxed under it. */
  pages: PageRef[]
}

export function reduceToolCalls(
  calls: readonly ToolCallView[],
  record: EventRecord,
): ToolCallView[] {
  const { event } = record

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
        input: asDetail(event.input),
        output: null,
        files: [],
        pages: [],
      },
    ]
  }

  if (event.type === "tool_end") {
    return calls.map((call) =>
      call.callId === event.callId
        ? {
            ...call,
            status: event.ok ? "ok" : "failed",
            output: asDetail(event.output),
            files: event.files ?? [],
            pages: event.pages ?? [],
          }
        : call,
    )
  }

  return [...calls]
}

/** One line for a run of finished calls: "Used browser open, web fetch and 2 more · 1 failed". */
export function summarizeToolRun(names: readonly string[], failed: number): string {
  const unique = [...new Set(names)]
  const shown = unique.slice(0, 2).join(", ")
  const more = unique.length > 2 ? ` and ${unique.length - 2} more` : ""
  const failures = failed > 0 ? ` · ${failed} failed` : ""

  return `Used ${shown}${more} (${names.length} calls)${failures}`
}
