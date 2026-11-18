// Settings sections, cards and rows: a small label over one card of
// hairline-divided rows.

import { cn } from "cn"
import type { ReactNode } from "react"

import { ExpandableText } from "./expandable-text"

/**
 * A group's heading, the same on every screen: one type size, an optional count, and a warning
 * dot when the group is what waits on the user.
 */
export function SectionHeading({
  title,
  description,
  count,
  tone,
  action,
}: {
  title: string
  /** One line under the title, when the heading needs to say what belongs in the group. */
  description?: string | undefined
  /** Rows in the group; shown after the title when given. */
  count?: number
  tone?: "warning"
  action?: ReactNode
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2 px-1">
      <div className="min-w-0 space-y-0.5">
        <h2
          className={cn(
            "flex items-center gap-2 text-sm font-medium",
            tone === "warning" ? "text-warning" : "text-foreground",
          )}
        >
          {tone === "warning" ? (
            <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
          ) : null}
          {title}
          {count === undefined ? null : (
            <span className="font-normal tabular-nums opacity-70">{count}</span>
          )}
        </h2>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {action ? <div className="flex items-center gap-1.5">{action}</div> : null}
    </div>
  )
}

/** A labelled settings group: the label (with an optional action on its right) over its content. */
export function SettingsSection({
  title,
  description,
  action,
  children,
  className,
}: {
  title: string
  description?: string | undefined
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={cn(
        "flex flex-col not-first:mt-6",
        // A heading that carries a description needs more room under it than the pair inside it.
        description ? "gap-2.5" : "gap-1.5",
        className,
      )}
    >
      <SectionHeading title={title} description={description} action={action} />
      {children}
    </section>
  )
}

/** The bordered card a group's rows stack in, separated by hairlines. */
export function SettingsCard({
  children,
  tone = "plain",
  className,
}: {
  children: ReactNode
  /** `warning` tints the edge for rows that wait on the user. */
  tone?: "plain" | "warning"
  className?: string | undefined
}) {
  return (
    <div
      className={cn(
        "divide-y divide-border overflow-hidden rounded-lg border bg-card",
        tone === "warning" ? "border-warning/20" : "border-border",
        className,
      )}
    >
      {children}
    </div>
  )
}

/**
 * A list of rows in the settings surface: one card, hairlines between rows. A screen that stacks
 * its own `<ul className="divide-y rounded-xl border">` chooses a different corner and a different
 * fill from every other list in the app, so the surface comes from here instead.
 */
export function SettingsList({
  children,
  className,
  labelledBy,
}: {
  children: ReactNode
  className?: string | undefined
  labelledBy?: string | undefined
}) {
  return (
    <SettingsCard className={className}>
      <ul aria-labelledby={labelledBy} className="divide-y divide-border">
        {children}
      </ul>
    </SettingsCard>
  )
}

/**
 * One row in a settings card: an optional leading glyph, a title with its description and an
 * optional status line, and the control on the right. Extra `children` sit under the row.
 */
export function SettingsRow({
  title,
  description,
  status,
  leading,
  control,
  children,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  status?: ReactNode
  leading?: ReactNode
  control?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("p-4", className)}>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {leading ? (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground ring-1 ring-border [&>img]:size-4.5 [&>svg]:size-4.5">
              {leading}
            </span>
          ) : null}
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className="text-md font-medium break-words text-foreground">{title}</h3>
            {description ? (
              <ExpandableText className="text-md text-muted-foreground">
                {description}
              </ExpandableText>
            ) : null}
            {status ? <div className="pt-0.5 text-xs text-muted-foreground">{status}</div> : null}
          </div>
        </div>
        {control ? (
          <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
            {control}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  )
}

/**
 * A quiet empty state with one short sentence and an optional action.
 */
export function SettingsEmptyState({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "grid justify-items-center gap-3 px-4 py-8 text-center text-md text-pretty text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  )
}
