// The tokenising worker: a chat code block asks for its Shiki HTML here, so a large or
// still-streaming block never runs on the thread that draws. The highlighter itself lives in
// ./syntax-highlight, shared with the fallback a page takes when it has no worker: one
// implementation, so both produce the same bytes.

import { highlightBlock, type HighlightJob, type HighlightResult } from "./syntax-highlight"

async function answer(job: HighlightJob): Promise<void> {
  const { html, ms } = await highlightBlock(job)
  const result: HighlightResult = { id: job.id, html, ms }

  self.postMessage(result)
}

self.addEventListener("message", (event: MessageEvent<HighlightJob>) => {
  void answer(event.data)
})
