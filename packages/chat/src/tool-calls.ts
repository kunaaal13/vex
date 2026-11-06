import type { EventRecord } from "@kriyabot/protocol/event-log"
import { isString } from "@kriyabot/shared/guards"

/** A tool chip in the chat: the projection of `tool_start` and `tool_end`. Browser-side only. */
export interface ToolCallView {
  callId: string
  threadId: number
  turnId: number
  name: string
  status: "running" | "ok" | "failed"
  firstSeq: number
  /** The call's arguments and result as short text, for the trace's expanded row. */
  input: string
  output: string
}

/** How much of a tool's arguments or result the trace keeps. */
const DETAIL_MAX = 2000

const detail = (value: unknown) => {
  const text = isString(value) ? value : JSON.stringify(value ?? "")

  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX)}…` : text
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
        input: detail(event.input),
        output: "",
      },
    ]
  }

  if (event.type === "tool_end") {
    return calls.map((call) =>
      call.callId === event.callId
        ? { ...call, status: event.ok ? "ok" : "failed", output: detail(event.output) }
        : call,
    )
  }

  return [...calls]
}
