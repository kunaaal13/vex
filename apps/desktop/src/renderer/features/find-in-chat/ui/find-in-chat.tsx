import type { DesktopFindResult } from "@vex/core/protocol/desktop"
import { cn } from "cn"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"

import { useHotkey } from "@/shared/hooks/use-hotkey"
import { desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import { ChevronDown, ChevronUp, X } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

import { findCountLabel } from "../model/find-count"

/**
 * The desktop app's find bar over a chat or room, opened with Cmd+F; it drives Chromium's find in
 * page. In a browser it renders nothing and leaves Cmd+F to the browser's own find.
 */
export function FindInChat({
  className,
  onOpenChange,
}: {
  className?: string
  /** Lets a chat make every loaded row searchable while the bar is open. */
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [result, setResult] = useState<DesktopFindResult | null>(null)
  const field = useRef<HTMLInputElement>(null)

  const find = desktopBridge()?.find ?? null

  useEffect(() => {
    if (!find || !open) return undefined

    field.current?.focus()

    const unsubscribe = find.onResult((next) => {
      setResult(next)
      // Chromium's find clears the page's focus; hand it back so typing keeps going here.
      field.current?.focus({ preventScroll: true })
    })

    return () => {
      unsubscribe()
      void find.stop().catch(() => {})
    }
  }, [find, open])

  useHotkey(
    "mod+f",
    () => {
      setOpen(true)
      onOpenChange?.(true)
      field.current?.focus()
      field.current?.select()
    },
    { enabled: Boolean(find) },
  )

  if (!find || !open) return null

  const search = (text: string, step: { findNext: boolean; forward: boolean }) => {
    // A failed call leaves the count as it was; the next keystroke tries again.
    void find.start({ text, ...step }).catch(() => {})
  }

  const onChange = (text: string) => {
    setQuery(text)

    if (!text) {
      setResult(null)
      void find.stop().catch(() => {})

      return
    }

    search(text, { findNext: false, forward: true })
  }

  const step = (forward: boolean) => {
    if (!query) return

    // Find continues from the active match only while nothing on the page is focused or selected;
    // the field's own caret would restart the search from the field.
    field.current?.blur()
    globalThis.getSelection()?.removeAllRanges()
    search(query, { findNext: true, forward })
  }

  const close = () => {
    setOpen(false)
    onOpenChange?.(false)
    setQuery("")
    setResult(null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault()
      close()
    } else if (event.key === "Enter") {
      event.preventDefault()
      step(!event.shiftKey)
    }
  }

  const count = findCountLabel(result)

  return (
    <search
      className={cn(
        "flex items-center gap-1 rounded-lg border border-border bg-popover py-1 pr-1 pl-2.5 text-popover-foreground shadow-popover has-[input:focus-visible]:focus-ring-field",
        className,
      )}
    >
      {/*
        A password field because Chromium's find skips them: a plain text field would count the
        query itself as a match and start every search inside the field. The text stays visible
        through -webkit-text-security; the shell draws the focus ring. A screen reader announces
        a password field, so this should become type="search" once the main process skips the
        field itself (cross-cuttings: "Find field announced as a password").
      */}
      <input
        ref={field}
        type="password"
        autoComplete="off"
        spellCheck={false}
        aria-label="Find in chat"
        placeholder="Find"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="w-44 min-w-0 bg-transparent text-sm outline-none [-webkit-text-security:none] placeholder:text-muted-foreground"
      />
      <output
        aria-live="polite"
        className="min-w-16 text-right text-2xs text-muted-foreground tabular-nums"
      >
        {count}
      </output>
      <IconTooltip label="Previous match (Shift+Enter)">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Previous match"
          disabled={!result?.matches}
          onClick={() => step(false)}
        >
          <ChevronUp aria-hidden="true" />
        </Button>
      </IconTooltip>
      <IconTooltip label="Next match (Enter)">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Next match"
          disabled={!result?.matches}
          onClick={() => step(true)}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      </IconTooltip>
      <IconTooltip label="Close (Esc)">
        <Button variant="ghost" size="icon-xs" aria-label="Close find" onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </IconTooltip>
    </search>
  )
}
