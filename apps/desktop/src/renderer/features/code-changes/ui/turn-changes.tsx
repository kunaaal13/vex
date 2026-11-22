import { totalStat } from "@vex/core/chat/changes"
import type { ChangedFile } from "@vex/core/engines/events"
import { cn } from "cn"

import { Button } from "@/shared/ui/button"
import { DiffStat } from "@/shared/ui/diff-stat"

import { DiffstatBar } from "./diffstat-bar"

/** A file's status as one quiet letter, coloured like a git status. */
const STATUS = {
  added: { letter: "A", tone: "text-success" },
  modified: { letter: "M", tone: "text-warning" },
  deleted: { letter: "D", tone: "text-destructive" },
  renamed: { letter: "R", tone: "text-info" },
} as const

/** A path as its file name, then its folder, dimmed. */
function PathLabel({ path }: { path: string }) {
  const at = path.lastIndexOf("/")

  return (
    <span className="flex min-w-0 items-baseline gap-1.5" title={path}>
      <span className="min-w-0 truncate text-foreground">{at < 0 ? path : path.slice(at + 1)}</span>
      {at < 0 ? null : <span className="truncate text-muted-foreground">{path.slice(0, at)}</span>}
    </span>
  )
}

/**
 * Under a CLI turn that changed files: how many and by how much, one row per file with its git
 * status. A row opens that file in the Changes panel; Review opens the panel on the turn.
 */
export function TurnChanges({
  files,
  truncated,
  onOpen,
}: {
  files: readonly ChangedFile[]
  truncated: boolean
  onOpen: (path: string | null) => void
}) {
  const total = totalStat(files)

  return (
    <div className="ms-0 max-w-2xl min-w-0 overflow-hidden rounded-xl border border-border-light bg-card sm:ms-10">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-light py-1 ps-3 pe-1.5 text-xs">
        <span className="font-medium">
          Changed {files.length} {files.length === 1 ? "file" : "files"}
        </span>
        <DiffStat added={total.added} removed={total.removed} />
        {truncated ? <span className="text-muted-foreground">· diff too large to show</span> : null}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="xs"
          className="h-6 px-2 text-2xs"
          onClick={() => onOpen(null)}
        >
          Review
        </Button>
      </div>
      <ul className="py-1">
        {files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className="flex w-full items-center gap-2.5 px-3 py-1 text-start text-xs text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring-inset pointer-coarse:min-h-11"
              onClick={() => onOpen(file.path)}
            >
              <span
                className={cn(
                  "w-3 shrink-0 text-center font-mono text-3xs",
                  STATUS[file.status].tone,
                )}
              >
                {STATUS[file.status].letter}
              </span>
              <PathLabel path={file.path} />
              <span className="flex-1" />
              {file.binary ? (
                <span className="text-3xs">binary</span>
              ) : (
                <>
                  <DiffStat added={file.added} removed={file.removed} />
                  <DiffstatBar added={file.added} removed={file.removed} />
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
