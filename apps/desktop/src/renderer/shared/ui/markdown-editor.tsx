import { cn } from "cn"
import { type ReactNode, useState } from "react"

import { Eye, PencilLine } from "@/shared/ui/icons"

import { Markdown } from "./markdown"
import { SegmentedControl, SegmentedControlItem } from "./segmented-control"

type Mode = "preview" | "edit"

const isMode = (value: string): value is Mode => value === "preview" || value === "edit"

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

/** A leading `---` block (SKILL.md style) as key/value pairs, and the markdown after it. */
function splitFrontmatter(value: string) {
  const match = FRONTMATTER.exec(value)

  if (!match) return { fields: [], body: value }

  const fields = (match[1] ?? "").split(/\r?\n/).flatMap((line): [string, string][] => {
    const at = line.indexOf(":")

    if (at <= 0) return []

    return [
      [
        line.slice(0, at).trim(),
        line
          .slice(at + 1)
          .trim()
          .replace(/^["']|["']$/g, ""),
      ],
    ]
  })

  return { fields, body: value.slice(match[0].length) }
}

/** The rendered document: frontmatter as a small header card, then the markdown. */
function Preview({ value }: { value: string }) {
  const { fields, body } = splitFrontmatter(value)

  return (
    <div className="grid gap-4">
      {fields.length > 0 ? (
        <dl className="grid gap-1.5 rounded-lg border border-border bg-card px-3.5 py-3 text-xs">
          {fields.map(([key, text]) => (
            <div key={key} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3">
              <dt className="text-muted-foreground capitalize">{key}</dt>
              <dd className={cn("text-foreground", key === "name" && "font-mono")}>{text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {body.trim() ? <Markdown text={body} /> : null}
    </div>
  )
}

/**
 * A markdown document you read rendered and switch to edit as source (USER.md, memory files,
 * skills). Opens on the preview when there is text, on the editor when there is none.
 */
export function MarkdownEditor({
  value,
  onChange,
  label,
  placeholder,
  empty,
  footer,
  defaultMode,
  className,
}: {
  value: string
  onChange: (value: string) => void
  /** The document's name, shown in the header and used as the field's label. */
  label: string
  placeholder?: string
  /** What the preview says when the document is empty. */
  empty?: ReactNode
  /** Under the document, inside the card: save state and buttons. */
  footer?: ReactNode
  /** Where it opens; by default the preview when there is text, the editor when there is none. */
  defaultMode?: Mode
  className?: string
}) {
  const [mode, setMode] = useState<Mode>(defaultMode ?? (value.trim() ? "preview" : "edit"))

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-border bg-card has-[textarea:focus-visible]:focus-ring-field",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <span className="font-mono text-xs text-muted-foreground">{label}</span>
        <SegmentedControl
          aria-label="View"
          value={mode}
          onValueChange={(next) => isMode(next) && setMode(next)}
          className="h-7"
        >
          <SegmentedControlItem value="preview">
            <Eye aria-hidden="true" />
            Preview
          </SegmentedControlItem>
          <SegmentedControlItem value="edit">
            <PencilLine aria-hidden="true" />
            Edit
          </SegmentedControlItem>
        </SegmentedControl>
      </div>
      {mode === "edit" ? (
        <textarea
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          spellCheck={false}
          className="min-h-80 flex-1 resize-none bg-transparent px-4 py-3 font-mono text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus-visible:focus-ring-inset"
        />
      ) : (
        <div className="min-h-80 flex-1 px-5 py-4">
          {value.trim() ? (
            <Preview value={value} />
          ) : (
            <button
              type="button"
              onClick={() => setMode("edit")}
              className="grid h-full min-h-72 w-full cursor-pointer place-items-center rounded-lg text-md text-muted-foreground transition-colors hover:text-foreground focus-visible:focus-ring-inset"
            >
              {empty ?? "Nothing here yet. Click to write."}
            </button>
          )}
        </div>
      )}
      {footer ? (
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2">
          {footer}
        </div>
      ) : null}
    </div>
  )
}
