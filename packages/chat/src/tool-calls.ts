import type { EventRecord } from "@kriyabot/protocol/event-log"

/** A tool chip in the chat: the projection of `tool_start` and `tool_end`. Browser-side only. */
export interface ToolCallView {
  callId: string
  threadId: number
  turnId: number
  name: string
  status: "running" | "ok" | "failed"
  firstSeq: number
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
      },
    ]
  }

  if (event.type === "tool_end") {
    return calls.map((call) =>
      call.callId === event.callId ? { ...call, status: event.ok ? "ok" : "failed" } : call,
    )
  }

  return [...calls]
}
