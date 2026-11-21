import { FileTree, useFileTree } from "@pierre/trees/react"
import { type ChangesView, totalStat } from "@vex/core/chat/changes"
import type { ChangedFile } from "@vex/core/engines/events"
import { cn } from "cn"
import { type PointerEvent, type ReactNode, useRef, useState } from "react"
import { z } from "zod"

import { useStoredState } from "@/shared/hooks/use-stored-state"
import { scrollBehavior } from "@/shared/lib/motion"
import { CodeDiff } from "@/shared/ui/code-diff"
import { DiffStat } from "@/shared/ui/diff-stat"
import { IconButton } from "@/shared/ui/icon-button"
import {
  AlignJustify,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FolderTree,
  GitCompare,
  ListView,
  WrapText,
  X,
} from "@/shared/ui/icons"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { Sheet, SheetContent, SheetTitle } from "@/shared/ui/sheet"
import { Skeleton } from "@/shared/ui/skeleton"
import { ErrorState } from "@/shared/ui/state-view"
import { IconTooltip } from "@/shared/ui/tooltip"

import { FILE_STATUS } from "../model/file-status"
import {
  type ChangesPatchLoader,
  type ChangesScope,
  useChangesPatch,
} from "../model/use-changes-patch"
import { DiffstatBar } from "./diffstat-bar"

/** What the pane shows: a turn's change set, the scope, and maybe one file to bring into view. */
export interface ChangesTarget {
  seq: number
  scope: ChangesScope
  path: string | null
}

/** The pane's width bounds, in px; dragging its edge stays inside them. */
const MIN_WIDTH = 380
const MAX_WIDTH = 1400

/** How the pane draws diffs, remembered per device. */
const ViewPrefs = z.object({
  width: z.number().min(MIN_WIDTH).max(MAX_WIDTH),
  split: z.boolean(),
  wrap: z.boolean(),
  /** The files as a flat list or a folder tree; null picks by how many there are. */
  files: z.enum(["list", "tree"]).nullable().default(null),
})

type ViewPrefs = z.infer<typeof ViewPrefs>

const DEFAULT_PREFS: ViewPrefs = { width: 760, split: false, wrap: true, files: null }

/** Below this width, side by side is too cramped; turning it on widens the drawer to this. */
const SPLIT_MIN_WIDTH = 1040

/** The folder tree's column; the drawer grows by it so the diffs keep their width. */
const TREE_WIDTH = 240

/** Past this many files, a folder tree reads better than a flat list (until one is picked). */
const TREE_FROM = 7

/** The tree inside its shadow root: no fill of its own, the app's UI font, quiet hover. */
const TREE_CSS = `
:host {
  --trees-bg-override: transparent;
  --trees-fg-override: var(--foreground);
  --trees-fg-muted-override: color-mix(in srgb, var(--foreground) 55%, transparent);
  --trees-selected-bg-override: color-mix(in srgb, var(--foreground) 7%, transparent);
  --trees-selected-fg-override: var(--foreground);
  --trees-bg-muted-override: color-mix(in srgb, var(--foreground) 5%, transparent);
  --trees-border-color-override: transparent;
  --trees-selected-focused-border-color-override: transparent;
  --trees-focus-ring-color-override: color-mix(in srgb, var(--primary) 50%, transparent);
  --trees-indent-guide-bg-override: color-mix(in srgb, var(--foreground) 8%, transparent);
  --trees-font-family-override: inherit;
  --trees-font-size-override: 12px;
  --trees-border-radius-override: 6px;
  --trees-git-lane-width-override: 14px;
  --trees-git-added-color-override: var(--success);
  --trees-git-modified-color-override: var(--warning);
  --trees-git-deleted-color-override: var(--destructive);
  --trees-git-renamed-color-override: var(--info);
  --trees-git-untracked-color-override: var(--success);
}
/* Names stay in the text colour; the status is the small letter at the row's end. */
[data-item-git-status] > [data-item-section="content"] { color: var(--trees-fg) !important; }
[data-item-section="git"] {
  font-family: var(--font-mono-family);
  font-size: 10px;
  font-weight: 600;
}
/* A folder's "something inside changed" dot is noise beside the files' own letters. */
[data-item-contains-git-change="true"] > [data-item-section="git"] { visibility: hidden; }
[data-item-type="folder"] > [data-item-section="content"] { color: var(--trees-fg-muted) !important; }
[data-item-section="decoration"] { font-family: var(--font-mono-family); font-size: 10px; }
[data-truncate-content='visible'] { overflow: hidden; text-overflow: ellipsis; }
[data-truncate-marker] { display: none; }
`

/** One icon button of the drawer's toolbar, with a tooltip; pressed when it is a toggle that is on. */
function ToolbarButton({
  label,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  pressed?: boolean | undefined
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <IconButton
      label={label}
      side="bottom"
      aria-pressed={pressed}
      disabled={disabled}
      className={cn("hover:text-foreground", pressed && "bg-hover text-foreground")}
      onClick={onClick}
    >
      {children}
    </IconButton>
  )
}

/** One choice of a segmented control drawn as an icon, with its name as a tooltip. */
function IconSegment({
  value,
  label,
  children,
}: {
  value: string
  label: string
  children: ReactNode
}) {
  return (
    <IconTooltip label={label} side="bottom">
      <SegmentedControlItem value={value} aria-label={label}>
        {children}
      </SegmentedControlItem>
    </IconTooltip>
  )
}

/** A few changed files, one row each: status letter, name, folder, counts and a diffstat bar. */
function FileList({
  files,
  active,
  onPick,
}: {
  files: readonly ChangedFile[]
  active: string | null
  onPick: (path: string) => void
}) {
  return (
    <ul className="px-1.5 py-1.5">
      {files.map((file) => {
        const at = file.path.lastIndexOf("/")

        return (
          <li key={file.path}>
            <button
              type="button"
              aria-current={file.path === active ? "true" : undefined}
              className={cn(
                "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors outline-none hover:bg-hover hover:text-foreground focus-visible:focus-ring-inset",
                file.path === active && "bg-hover text-foreground",
              )}
              title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              onClick={() => onPick(file.path)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "w-3 shrink-0 text-center font-mono text-2xs",
                  FILE_STATUS[file.status].tone,
                )}
              >
                {FILE_STATUS[file.status].letter}
              </span>
              <span className="sr-only">{FILE_STATUS[file.status].label}</span>
              <span className="shrink-0 text-foreground">
                {at < 0 ? file.path : file.path.slice(at + 1)}
              </span>
              {at < 0 ? null : (
                <span className="min-w-0 truncate text-muted-foreground">
                  {file.path.slice(0, at)}
                </span>
              )}
              <span className="flex-1" />
              {file.binary ? (
                <span className="text-2xs">binary</span>
              ) : (
                <>
                  <DiffStat added={file.added} removed={file.removed} />
                  <DiffstatBar added={file.added} removed={file.removed} />
                </>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The changed files as a folder tree with their git status and `+a −b`. Keyed by its file list,
 * so a new list builds a new tree.
 */
function FileTreeList({
  files,
  onPick,
}: {
  files: readonly ChangedFile[]
  onPick: (path: string) => void
}) {
  const stats = new Map(files.map((file) => [file.path, file]))

  const { model } = useFileTree({
    paths: files.map((file) => file.path),
    initialExpansion: "open",
    flattenEmptyDirectories: true,
    density: "compact",
    search: false,
    gitStatus: files.map((file) => ({ path: file.path, status: file.status })),
    unsafeCSS: TREE_CSS,
    renderRowDecoration: ({ item }) => {
      const file = stats.get(item.path)

      if (!file || file.binary) return null

      // Only the sides that changed, each in its colour.
      const parts = [
        ...(file.added > 0 ? [{ text: `+${file.added}`, color: "var(--success)" }] : []),
        ...(file.removed > 0 ? [{ text: ` −${file.removed}`, color: "var(--destructive)" }] : []),
      ]

      return parts.length > 0 ? { text: parts.map((part) => part.text).join(""), parts } : null
    },
    onSelectionChange: (paths) => {
      const path = paths.at(-1)

      if (path && stats.has(path)) onPick(path)
    },
  })

  return <FileTree model={model} aria-label="Changed files" className="min-h-0 flex-1 px-1.5" />
}

/** While the patch loads: two file cards' worth of grey lines. */
function DiffSkeleton() {
  return (
    <output className="grid gap-3" aria-label="Loading the diff">
      {[0, 1].map((card) => (
        <div key={card} className="grid gap-2 rounded-lg border border-border-light p-3">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </output>
  )
}

/**
 * The review drawer, floating over the chat inset from the window's edges: what one turn changed (step through turns with the
 * arrows) or everything the chat changed, as real diffs from the bot folder's checkpoints. The
 * files sit on top (a list, or a tree when there are many); each file's diff folds under its
 * header. Drag the left edge to resize; width, split view and wrap are remembered per device.
 */
export function ChangesPanel({
  botId,
  changes,
  target,
  onTarget,
  onClose,
  load,
  footer,
}: {
  botId: number
  changes: readonly ChangesView[]
  target: ChangesTarget
  onTarget: (target: ChangesTarget) => void
  onClose: () => void
  load: ChangesPatchLoader
  /** Shown under the diffs: a project chat's git actions. */
  footer?: ReactNode
}) {
  const [prefs, setPrefs] = useStoredState("vex-changes-pane", ViewPrefs, DEFAULT_PREFS)
  const diffsRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(prefs.width)
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const [active, setActive] = useState<string | null>(target.path)
  // Held here, so closing plays the drawer's exit before the owner unmounts it.
  const [open, setOpen] = useState(true)

  const index = Math.max(
    0,
    changes.findIndex((entry) => entry.seq === target.seq),
  )
  const latest = changes.at(-1)
  // All changes read from the newest change set, which carries the chat's diff so far.
  const set = target.scope === "chat" ? latest : changes[index]
  const files = (target.scope === "chat" ? set?.chatFiles : set?.files) ?? []
  const total = totalStat(files)
  const patch = useChangesPatch(botId, set?.seq ?? null, target.scope, load)
  const split = prefs.split
  const allFolded = files.length > 0 && files.every((file) => folded.has(file.path))
  const fileView = prefs.files ?? (files.length >= TREE_FROM ? "tree" : "list")
  // `width` is the diffs' own; a tree column widens the drawer instead of squeezing them.
  const treeWidth = fileView === "tree" ? TREE_WIDTH : 0

  const scrollTo = (path: string) => {
    setActive(path)
    setFolded((current) => new Set([...current].filter((entry) => entry !== path)))
    diffsRef.current
      ?.querySelector(`[data-path="${CSS.escape(path)}"]`)
      ?.scrollIntoView({ block: "start", behavior: scrollBehavior() })
  }

  const toggle = (path: string) =>
    setFolded((current) =>
      current.has(path)
        ? new Set([...current].filter((entry) => entry !== path))
        : new Set([...current, path]),
    )

  // Dragging the left edge resizes the pane; the width is saved when the drag ends.
  const startResize = (event: PointerEvent<HTMLButtonElement>) => {
    // The drawer's right edge sits 12px in from the window's.
    const right = window.innerWidth - 12
    const handle = event.currentTarget
    let last = width

    handle.setPointerCapture(event.pointerId)

    const move = (moved: globalThis.PointerEvent) => {
      last = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, right - moved.clientX - treeWidth))
      setWidth(last)
    }

    const end = () => {
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", end)
      setPrefs({ ...prefs, width: last })
    }

    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", end)
  }

  const step = (by: number) => {
    const next = changes[index + by]

    if (next) onTarget({ seq: next.seq, scope: "turn", path: null })
  }

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (!next) onClose()
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        style={{ width: width + treeWidth }}
        className="gap-0 overflow-hidden rounded-xl border border-border-light bg-app-content p-0 shadow-dialog data-[side=right]:inset-y-3 data-[side=right]:right-3 data-[side=right]:h-auto data-[side=right]:max-w-[calc(100vw-1.5rem)] data-[side=right]:border-l data-[side=right]:sm:max-w-[calc(100vw-1.5rem)]"
      >
        <button
          type="button"
          aria-label="Resize the changes drawer (arrow keys)"
          className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize transition-colors outline-none hover:bg-border focus-visible:focus-ring-inset"
          onPointerDown={startResize}
          onKeyDown={(event) => {
            const by = { ArrowLeft: 32, ArrowRight: -32 }[event.key]

            if (by === undefined) return

            event.preventDefault()

            const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width + by))

            setWidth(next)
            setPrefs({ ...prefs, width: next })
          }}
        />
        <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border-light pr-2 pl-4">
          <GitCompare className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <SheetTitle className="mr-1.5 text-sm font-medium">Changes</SheetTitle>
          <SegmentedControl
            aria-label="Show"
            value={target.scope}
            onValueChange={(value) =>
              onTarget({ ...target, scope: value === "chat" ? "chat" : "turn", path: null })
            }
          >
            <SegmentedControlItem value="turn">Turn</SegmentedControlItem>
            <SegmentedControlItem value="chat">All changes</SegmentedControlItem>
          </SegmentedControl>
          {target.scope === "turn" && changes.length > 1 ? (
            <span className="flex items-center text-2xs text-muted-foreground tabular-nums">
              <ToolbarButton label="Earlier turn" disabled={index === 0} onClick={() => step(-1)}>
                <ChevronLeft aria-hidden="true" />
              </ToolbarButton>
              {index + 1} of {changes.length}
              <ToolbarButton
                label="Later turn"
                disabled={index === changes.length - 1}
                onClick={() => step(1)}
              >
                <ChevronRight aria-hidden="true" />
              </ToolbarButton>
            </span>
          ) : null}
          <span className="flex-1" />
          <ToolbarButton
            label={prefs.split ? "Show unified" : "Show side by side"}
            pressed={split}
            onClick={() => {
              // Side by side needs room: turning it on widens the drawer.
              const wider = prefs.split ? width : Math.max(width, SPLIT_MIN_WIDTH)

              setWidth(wider)
              setPrefs({ ...prefs, split: !prefs.split, width: wider })
            }}
          >
            {prefs.split ? <Columns2 aria-hidden="true" /> : <AlignJustify aria-hidden="true" />}
          </ToolbarButton>
          <ToolbarButton
            label={prefs.wrap ? "Don't wrap long lines" : "Wrap long lines"}
            pressed={prefs.wrap}
            onClick={() => setPrefs({ ...prefs, wrap: !prefs.wrap })}
          >
            <WrapText aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label={allFolded ? "Expand all" : "Collapse all"}
            onClick={() =>
              setFolded(allFolded ? new Set() : new Set(files.map((file) => file.path)))
            }
          >
            {allFolded ? (
              <ChevronsUpDown aria-hidden="true" />
            ) : (
              <ChevronsDownUp aria-hidden="true" />
            )}
          </ToolbarButton>
          <ToolbarButton label="Close changes" onClick={() => setOpen(false)}>
            <X aria-hidden="true" />
          </ToolbarButton>
        </header>
        <div className="flex shrink-0 flex-col border-b border-border-light">
          <div className="flex h-9 items-center gap-2 px-4 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {files.length} {files.length === 1 ? "file" : "files"} changed
            </span>
            <DiffStat added={total.added} removed={total.removed} />
            <DiffstatBar added={total.added} removed={total.removed} />
            <span className="flex-1" />
            <SegmentedControl
              aria-label="Files as"
              value={fileView}
              onValueChange={(value) =>
                setPrefs({ ...prefs, files: value === "tree" ? "tree" : "list" })
              }
            >
              <IconSegment value="list" label="Files as a list">
                <ListView aria-hidden="true" />
              </IconSegment>
              <IconSegment value="tree" label="Files as a folder tree">
                <FolderTree aria-hidden="true" />
              </IconSegment>
            </SegmentedControl>
          </div>
          {fileView === "list" ? (
            <FileList files={files} active={active} onPick={scrollTo} />
          ) : null}
        </div>
        {/* Tree: a folder column beside the diffs. List: the files sit above them. */}
        <div className="flex min-h-0 flex-1">
          {fileView === "tree" ? (
            <div
              style={{ width: TREE_WIDTH }}
              className="flex shrink-0 flex-col border-r border-border-light py-2"
            >
              <FileTreeList key={`${set?.seq}:${target.scope}`} files={files} onPick={scrollTo} />
            </div>
          ) : null}
          {/* A named region: a screen reader can jump to the diffs, and the browser tabs into a
              scroll container on its own, so arrow keys scroll it without a second tab stop. */}
          <section
            ref={diffsRef}
            aria-label="File diffs"
            className="min-h-0 min-w-0 flex-1 overflow-auto p-3"
          >
            {patch.loading ? <DiffSkeleton /> : null}
            {patch.error ? (
              <ErrorState
                message="Couldn't load the diff."
                onRetry={patch.retry}
                className="px-1 py-2"
              />
            ) : null}
            {set?.truncated && patch.files.length === 0 && !patch.loading ? (
              <p className="px-1 text-sm text-muted-foreground">
                This diff is too large to show here; the files and counts above are complete.
              </p>
            ) : null}
            <div className="grid gap-3">
              {patch.files.map((file) => (
                <section
                  key={file.name}
                  data-path={file.name}
                  // The file the pane opened on comes into view once.
                  ref={
                    file.name === target.path
                      ? (node) => node?.scrollIntoView({ block: "start" })
                      : undefined
                  }
                  className="scroll-mt-3 overflow-hidden rounded-lg border border-border-light"
                >
                  <CodeDiff
                    fileDiff={file}
                    split={split}
                    wrap={prefs.wrap}
                    collapsed={folded.has(file.name)}
                    onToggle={() => toggle(file.name)}
                  />
                </section>
              ))}
            </div>
          </section>
        </div>
        {footer}
      </SheetContent>
    </Sheet>
  )
}
