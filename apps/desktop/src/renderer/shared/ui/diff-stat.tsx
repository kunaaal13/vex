/**
 * A change's size as `+a −b`, the way a file's header and a summary line show it.
 *
 * Kept out of `code-diff.tsx`: this is a pair of numbers, and the diff viewer behind that file is a
 * few hundred kilobytes of syntax highlighting a chat row must not load to say "+12 −3".
 */
export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-3xs tabular-nums">
      {added > 0 ? <span className="text-success">+{added}</span> : null}
      {removed > 0 ? <span className="text-destructive">−{removed}</span> : null}
    </span>
  )
}
