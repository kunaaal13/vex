import { cn } from "cn"
import { type ReactNode, useLayoutEffect, useRef, useState } from "react"

/** Tailwind needs whole class names, so each allowed clamp is spelled out. */
const CLAMP = {
  1: "line-clamp-1",
  2: "line-clamp-2",
  3: "line-clamp-3",
  6: "line-clamp-6",
} as const

/**
 * Text cut to a few lines with "See more" when (and only when) it overflows; clicking opens the
 * whole text in place, and "Show less" folds it again.
 */
export function ExpandableText({
  children,
  lines = 2,
  className,
}: {
  children: ReactNode
  lines?: keyof typeof CLAMP
  className?: string
}) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)

  useLayoutEffect(() => {
    const element = ref.current

    if (!element || open) return undefined

    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1)

    // New text inside the same box changes what overflows, not always the box's size.
    const resized = new ResizeObserver(measure)
    const edited = new MutationObserver(measure)

    measure()
    resized.observe(element)
    edited.observe(element, { childList: true, subtree: true, characterData: true })

    return () => {
      resized.disconnect()
      edited.disconnect()
    }
  }, [open])

  return (
    <div className="grid gap-0.5">
      <p ref={ref} className={cn("min-w-0 whitespace-pre-line", !open && CLAMP[lines], className)}>
        {children}
      </p>
      {overflows || open ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={(event) => {
            // Rows can be links or toggles themselves; this click only folds the text.
            event.preventDefault()
            event.stopPropagation()
            setOpen(!open)
          }}
          className="cursor-pointer justify-self-end rounded-sm text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:focus-ring pointer-coarse:min-h-11"
        >
          {open ? "Show less" : "See more"}
        </button>
      ) : null}
    </div>
  )
}
