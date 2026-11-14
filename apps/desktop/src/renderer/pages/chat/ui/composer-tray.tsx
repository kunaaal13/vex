import { cn } from "cn"
import type { ReactNode } from "react"

/**
 * A strip docked on top of the composer, inset from its edges (the queue, a usage limit). Several
 * stack as one tray: only the top one rounds its corners.
 */
export function ComposerTray({
  label,
  tone = "default",
  children,
  className,
}: {
  label: string
  tone?: "default" | "warning"
  children: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "mx-3 border border-b-0 px-2.5 py-1.5 backdrop-blur-xl first:rounded-t-xl",
        tone === "warning"
          ? "border-warning/30 bg-warning/10"
          : "border-surface-border bg-composer-surface/80",
        className,
      )}
    >
      {children}
    </section>
  )
}
