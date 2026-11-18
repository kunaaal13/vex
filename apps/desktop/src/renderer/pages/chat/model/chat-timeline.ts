import type { ChatMessage } from "@vex/core/chat/messages"
import type { ToolCallView } from "@vex/core/chat/tool-calls"
import { withoutCliNotices } from "@vex/core/engines/acp-events"
import { isQuietReply } from "@vex/core/routines/watch"

/**
 * The row a message's first event is drawn in, as the timeline keys it and as a jump to that
 * message names it. The two have to agree: the list draws a window of rows, so a message it is not
 * drawing has to be found by its key rather than looked up in the document.
 */
export function messageRow(seq: number): string {
  return `n${seq}`
}

/** Each turn's finished reply text (its bot messages joined), for the footer's copy button. */
export function turnReplyTexts(messages: readonly ChatMessage[]): Map<number, string> {
  const texts = new Map<number, string>()

  for (const message of messages) {
    if (message.role !== "assistant" || message.status !== "done") continue

    const text = withoutCliNotices(message.text).trim()

    if (!text || isQuietReply(text)) continue

    const before = texts.get(message.turnId)

    texts.set(message.turnId, before ? `${before}\n\n${text}` : text)
  }

  return texts
}

/** Only ordinary tool chips can fold; other rows retain their original content. */
export type TimelineEntry<Row> = { seq: number; node: Row } | { seq: number; call: ToolCallView }

/** Orders timeline rows by event position and folds adjacent settled chips into a run. */
export function groupToolRuns<Row>(entries: readonly TimelineEntry<Row>[]) {
  const rows: (TimelineEntry<Row> | { seq: number; calls: ToolCallView[] })[] = []
  let run: { seq: number; call: ToolCallView }[] = []

  const flush = () => {
    const [first] = run

    if (!first) return

    if (run.length === 1) rows.push(first)
    else rows.push({ seq: first.seq, calls: run.map((entry) => entry.call) })

    run = []
  }

  for (const entry of entries.toSorted((a, b) => a.seq - b.seq)) {
    if ("call" in entry && entry.call.status !== "running") {
      run.push(entry)
      continue
    }

    flush()
    rows.push(entry)
  }

  flush()

  return rows
}
