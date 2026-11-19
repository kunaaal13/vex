import { type ComponentProps, lazy, Suspense } from "react"

import { Delayed } from "@/shared/ui/delayed"

const TextDiffContent = lazy(() =>
  import("./code-diff").then(({ TextDiffContent }) => ({ default: TextDiffContent })),
)

/** A diff of two texts, loaded when an expanded chat detail needs it. */
export function TextDiff(props: ComponentProps<typeof TextDiffContent>) {
  return (
    <Suspense
      fallback={
        <Delayed>
          <p className="px-3 py-2 text-xs text-muted-foreground">Loading diff…</p>
        </Delayed>
      }
    >
      <TextDiffContent {...props} />
    </Suspense>
  )
}
