import { lazy, Suspense } from "react"

const ToolDiffView = lazy(() =>
  import("./tool-diff-view").then((module) => ({ default: module.ToolDiffView })),
)

/** A file's new text while the diff viewer loads: what the edit wrote, without the colouring. */
function PendingDiff({ text }: { text: string }) {
  return (
    <pre className="max-h-64 overflow-auto rounded-lg bg-chat-code-surface px-3 py-2 font-mono text-2xs break-all whitespace-pre-wrap">
      {text}
    </pre>
  )
}

/**
 * An edit's diff under the call that made it. The viewer behind it is a few hundred kilobytes, so
 * it loads when a row is first opened rather than with the chat.
 */
export function ToolDiff({
  path,
  oldText,
  newText,
}: {
  path: string
  oldText: string | null
  newText: string
}) {
  return (
    <Suspense fallback={<PendingDiff text={newText} />}>
      <ToolDiffView path={path} oldText={oldText} newText={newText} />
    </Suspense>
  )
}
