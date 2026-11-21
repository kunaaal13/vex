/** The counts in a change summary, with zero sides omitted. */
export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-2xs tabular-nums">
      {added > 0 ? <span className="text-success">+{added}</span> : null}
      {removed > 0 ? <span className="text-destructive">−{removed}</span> : null}
    </span>
  )
}
