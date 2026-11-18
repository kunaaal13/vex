import { CodeDiff, diffOfTexts } from "@/shared/ui/code-diff"

/** An edit's diff, drawn by Pierre's viewer; loaded on first use (`tool-diff.tsx`). */
export function ToolDiffView({
  path,
  oldText,
  newText,
}: {
  path: string
  oldText: string | null
  newText: string
}) {
  return <CodeDiff fileDiff={diffOfTexts(path, oldText, newText)} />
}
