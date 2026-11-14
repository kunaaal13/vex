import type { FileDiff } from "@kriyabot/protocol/engine-event"
import { cn } from "cn"
import { useMemo } from "react"

import { type DiffStat, fileDiffRows } from "@/shared/lib/line-diff"

const ROW = {
  same: "",
  added: "bg-success/10",
  removed: "bg-destructive/10",
} as const

const MARK = { same: " ", added: "+", removed: "−" } as const

const GUTTER = {
  same: "text-muted-foreground/50",
  added: "text-success",
  removed: "text-destructive",
} as const

/** A path as its file name, then the folder it sits in, dimmed. */
function PathLabel({ path }: { path: string }) {
  const at = path.lastIndexOf("/")
  const name = at < 0 ? path : path.slice(at + 1)
  const folder = at < 0 ? "" : path.slice(0, at)

  return (
    <span className="flex min-w-0 items-baseline gap-1.5" title={path}>
      <span className="shrink-0 font-medium text-foreground">{name}</span>
      {folder ? <span className="truncate text-muted-foreground/70">{folder}</span> : null}
    </span>
  )
}

/** "+3 −1", coloured; a new file reads "new". */
export function DiffStatLabel({ stat, created }: { stat: DiffStat; created: boolean }) {
  return (
    <span className="shrink-0 font-mono text-3xs tabular-nums">
      {created ? <span className="mr-1.5 text-muted-foreground">new</span> : null}
      <span className="text-success">+{stat.added}</span>{" "}
      <span className="text-destructive">−{stat.removed}</span>
    </span>
  )
}

/**
 * One file's change: its name and `+a −b`, then the changed lines with three lines of context,
 * the rest folded. Scrolls inside a fixed height.
 */
export function FileDiffView({ diff, className }: { diff: FileDiff; className?: string }) {
  const { rows, stat } = useMemo(() => fileDiffRows(diff.oldText, diff.newText), [diff])

  return (
    <div className={cn("overflow-hidden rounded-lg border border-border-light", className)}>
      <div className="flex items-center gap-3 border-b border-border-light px-2.5 py-1.5 text-2xs">
        <PathLabel path={diff.path} />
        <span className="flex-1" />
        <DiffStatLabel stat={stat} created={diff.oldText === null} />
      </div>
      <div className="max-h-80 overflow-auto overscroll-contain bg-chat-code-surface py-1 font-mono text-2xs leading-5">
        {rows.map((row) =>
          row.kind === "fold" ? (
            <p key={row.id} className="px-3 text-muted-foreground/60 select-none">
              ⋯ {row.hidden} unchanged {row.hidden === 1 ? "line" : "lines"}
            </p>
          ) : (
            <p
              key={row.id}
              className={cn("grid grid-cols-[1.25rem_minmax(0,1fr)] pe-3", ROW[row.kind])}
            >
              <span aria-hidden="true" className={cn("text-center select-none", GUTTER[row.kind])}>
                {MARK[row.kind]}
              </span>
              <span className="break-all whitespace-pre-wrap">
                <span className="sr-only">{row.kind === "same" ? "" : `${row.kind}: `}</span>
                {row.text || " "}
              </span>
            </p>
          ),
        )}
      </div>
    </div>
  )
}
