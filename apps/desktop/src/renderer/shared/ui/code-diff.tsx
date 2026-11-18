// One file's diff, drawn by Pierre's diff viewer in the app's surfaces, code font and code theme.

import { type FileDiffMetadata, parseDiffFromFile, registerCustomTheme } from "@pierre/diffs"
import { FileDiff } from "@pierre/diffs/react"
import { cn } from "cn"
import { useSyncExternalStore } from "react"

import {
  CODE_THEMES,
  currentCodeTheme,
  PIERRE_THEME_NAMES,
  pierreThemeLoader,
  subscribeCodeTheme,
} from "@/shared/lib/code-theme"
import { PLAIN_LINE_DIFF_LENGTH, proseMarkLength } from "@/shared/lib/prose-word-diff"
import { currentTheme, subscribeTheme } from "@/shared/lib/theme"
import { ChevronRight, FileText } from "@/shared/ui/icons"

// Pierre's soft, vibrant and colour-blind variants, loaded only when picked.
for (const name of PIERRE_THEME_NAMES) {
  const load = pierreThemeLoader(name)

  if (!load) continue

  registerCustomTheme(name, async () => {
    const theme = (await load()).default

    // The JSON says "light" or "dark" as a plain string; Shiki wants the literal.
    return { ...theme, type: theme.type === "light" ? "light" : "dark" }
  })
}

/** A tint of `color` over the page, `amount` percent strong. */
const tint = (color: string, amount: number) =>
  `color-mix(in srgb, var(--app-content) ${100 - amount}%, var(${color}))`

/** Extensions whose files hold prose rather than code: a document, a prompt, a role description. */
const PROSE_EXTENSIONS = new Set([".adoc", ".markdown", ".md", ".mdx", ".rst", ".txt"])

/**
 * Whether a changed file reads as prose. Prose diffs mark the words that changed, since a reader
 * follows sentences; code diffs keep the line's own highlighting.
 */
export function isProsePath(path: string): boolean {
  const at = path.lastIndexOf(".")

  if (at <= 0) return false

  return PROSE_EXTENSIONS.has(path.slice(at).toLowerCase())
}

/**
 * Styles inside the viewer's shadow root: the page's own surface instead of the code theme's
 * fill, soft added and removed rows in the app's success and destructive colours, and the app's
 * code font. The theme still colours the tokens.
 */
const UNSAFE_CSS = `
:host {
  --surface: var(--app-content);
  --diffs-font-family: var(--font-mono-family);
  --diffs-header-font-family: inherit;
  --diffs-font-size: 12px;
  --diffs-line-height: 20px;
  --diffs-bg: var(--surface) !important;
  --diffs-light-bg: var(--surface) !important;
  --diffs-dark-bg: var(--surface) !important;
  --diffs-token-light-bg: transparent;
  --diffs-token-dark-bg: transparent;
  --diffs-bg-context: var(--surface) !important;
  --diffs-bg-context-number: var(--surface) !important;
  --diffs-bg-hover: ${tint("--foreground", 4)} !important;
  --diffs-bg-separator: ${tint("--foreground", 4)} !important;
  --diffs-bg-buffer: ${tint("--foreground", 6)} !important;
  --diffs-bg-addition: ${tint("--success", 9)} !important;
  --diffs-bg-addition-number: ${tint("--success", 13)} !important;
  --diffs-bg-addition-hover: ${tint("--success", 15)} !important;
  --diffs-bg-addition-emphasis: ${tint("--success", 22)} !important;
  --diffs-bg-deletion: ${tint("--destructive", 9)} !important;
  --diffs-bg-deletion-number: ${tint("--destructive", 13)} !important;
  --diffs-bg-deletion-hover: ${tint("--destructive", 15)} !important;
  --diffs-bg-deletion-emphasis: ${tint("--destructive", 22)} !important;
  background-color: var(--surface) !important;
}

[data-line-type="change-addition"],
[data-line-type="change-deletion"] {
  --diffs-bg: var(--app-content) !important;
}

[data-diffs-header],
[data-diff],
[data-file] {
  background-color: var(--surface) !important;
}

[data-line-type="context"],
[data-line-type="context-expanded"],
[data-separator],
[data-separator-wrapper],
[data-separator-content] {
  --diffs-line-bg: var(--surface) !important;
  background-color: var(--surface) !important;
}

[data-separator-content] {
  color: color-mix(in srgb, var(--foreground) 45%, transparent) !important;
  font-family: inherit !important;
  font-size: 11px !important;
}
`

/** A diff of two texts of one file (an approval card's snippet), as Pierre's file metadata. */
export function diffOfTexts(
  path: string,
  oldText: string | null,
  newText: string,
): FileDiffMetadata {
  return parseDiffFromFile(oldText === null ? null : { name: path, contents: oldText }, {
    name: path,
    contents: newText,
  })
}

/** Lines added and removed in one file's diff. */
export function diffStat(fileDiff: FileDiffMetadata): { added: number; removed: number } {
  let added = 0
  let removed = 0

  for (const hunk of fileDiff.hunks) {
    added += hunk.additionLines
    removed += hunk.deletionLines
  }

  return { added, removed }
}

/** "+3 −1", coloured; a zero side is left out. */
export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-3xs tabular-nums">
      {added > 0 ? <span className="text-success">+{added}</span> : null}
      {removed > 0 ? <span className="text-destructive">−{removed}</span> : null}
    </span>
  )
}

/**
 * A file's header row: a fold chevron (when `onToggle`), icon, name, its folder dimmed, then
 * `+a −b`; renames show the old name.
 */
function DiffFileHeader({
  fileDiff,
  collapsed,
  onToggle,
}: {
  fileDiff: FileDiffMetadata
  collapsed: boolean
  onToggle: (() => void) | undefined
}) {
  const path = fileDiff.name
  const at = path.lastIndexOf("/")
  const stat = diffStat(fileDiff)
  const renamed = fileDiff.prevName && fileDiff.prevName !== path ? fileDiff.prevName : null

  return (
    <button
      type="button"
      // Without a toggle the row is only a label; it stays out of the tab order.
      tabIndex={onToggle ? 0 : -1}
      aria-expanded={onToggle ? !collapsed : undefined}
      className={cn(
        "flex h-9 w-full min-w-0 items-center gap-2 bg-app-content px-3 text-left font-sans text-xs",
        !collapsed && "border-b border-border-light",
        onToggle && "cursor-pointer hover:bg-hover",
      )}
      title={renamed ? `${renamed} → ${path}` : path}
      onClick={onToggle}
    >
      {onToggle ? (
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            !collapsed && "rotate-90",
          )}
          aria-hidden="true"
        />
      ) : null}
      <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      {renamed ? (
        <span className="shrink-0 text-muted-foreground line-through">
          {renamed.slice(renamed.lastIndexOf("/") + 1)}
        </span>
      ) : null}
      <span className="shrink-0 font-medium text-foreground">
        {at < 0 ? path : path.slice(at + 1)}
      </span>
      {at < 0 ? null : (
        <span className="min-w-0 truncate text-muted-foreground">{path.slice(0, at)}</span>
      )}
      <span className="flex-1" />
      {fileDiff.type === "new" ? <span className="text-3xs text-muted-foreground">new</span> : null}
      {fileDiff.type === "deleted" ? (
        <span className="text-3xs text-muted-foreground">deleted</span>
      ) : null}
      <DiffStat added={stat.added} removed={stat.removed} />
    </button>
  )
}

/**
 * One file's change: unified (or `split`), long lines wrapped unless `wrap` is off, coloured by
 * the code theme on the page's own surface. A prose file's changed words are marked; a code file
 * keeps its line diff's own highlights. `header` adds the file's name and counts on top.
 */
export function CodeDiff({
  fileDiff,
  header = true,
  split = false,
  wrap = true,
  collapsed = false,
  onToggle,
  className = "",
}: {
  fileDiff: FileDiffMetadata
  header?: boolean
  /** Old and new side by side, for a wide surface. */
  split?: boolean
  wrap?: boolean
  /** Only the header shows; `onToggle` (a click on it) opens it again. */
  collapsed?: boolean
  onToggle?: (() => void) | undefined
  className?: string
}) {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme)
  const codeTheme = CODE_THEMES[useSyncExternalStore(subscribeCodeTheme, currentCodeTheme)]
  // Pierre's newest word marks join a short untouched run between two edits ("back" "the" "way"
  // → "back the way"), so a rewritten sentence reads as one changed phrase; code keeps the marks
  // it has always had.
  const prose = isProsePath(fileDiff.name)
  // A prose paragraph is often longer than Pierre's 1,000-character mark limit, so it gets more
  // room up to the length its own edits can pay for; code keeps the line diff it always had.
  const maxLineDiffLength = prose ? proseMarkLength(fileDiff) : PLAIN_LINE_DIFF_LENGTH

  return (
    <FileDiff
      fileDiff={fileDiff}
      className={className}
      options={{
        theme: { light: codeTheme.light, dark: codeTheme.dark },
        themeType: theme,
        diffStyle: split ? "split" : "unified",
        overflow: wrap ? "wrap" : "scroll",
        lineDiffType: prose ? "word-alt" : "word",
        maxLineDiffLength,
        disableFileHeader: !header,
        collapsed,
        unsafeCSS: UNSAFE_CSS,
      }}
      renderCustomHeader={(file) => (
        <DiffFileHeader fileDiff={file} collapsed={collapsed} onToggle={onToggle} />
      )}
    />
  )
}
