// Settings sections, cards and rows: a small label over one card of
// hairline-divided rows.

import { cn } from "cn"
import type { ReactNode } from "react"

import { ExpandableText } from "./expandable-text"

/** A group's heading, the same on every screen: one type size, an optional count, and a warning
 * dot when the group is what waits on the user. It aligns with the card edge under it. */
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
  count?: number | undefined
  tone?: "warning"
  action?: ReactNode
}) {
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-1 space-y-0.5">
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
      {action ? (
        <div className="flex max-w-full flex-wrap items-center gap-1.5">{action}</div>
      ) : null}
    </div>
  )
}

/** A labelled settings group: the label (with an optional action on its right) over its content. */
export function SettingsSection({
  title,
  description,
  count,
  action,
  children,
  className,
}: {
  title: string
  description?: string | undefined
  /** Rows in the group, shown after the title when knowing how many helps. */
  count?: number | undefined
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
      <SectionHeading title={title} description={description} count={count} action={action} />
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
  className?: string
}) {
  return (
    <div
      className={cn(
        "divide-y divide-border overflow-hidden rounded-xl border bg-card",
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
  labelledBy,
}: {
  children: ReactNode
  labelledBy?: string | undefined
}) {
  return (
    <SettingsCard>
      <ul aria-labelledby={labelledBy} className="divide-y divide-border">
        {children}
      </ul>
    </SettingsCard>
  )
}

/**
 * One row in a settings card: an optional mark, a title with its description and an optional
 * status line, and the control on the right. Extra `children` sit under the row.
 *
 * A row carries one mark, never both. `logo` is for a brand mark — a provider's or an app's own
 * picture — and boxes it so unlike marks share one silhouette. `icon` is for a plain glyph and
 * draws it bare at text size: a box around an outline glyph is a second border in a list that is
 * already hairlines.
 */
export function SettingsRow({
  title,
  description,
  status,
  icon,
  logo,
  logoShape,
  control,
  children,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  status?: ReactNode
  /** A plain glyph, drawn at 16px in the muted ink beside the title. */
  icon?: ReactNode
  /** A brand mark, drawn at 16px inside a 32px tile. */
  logo?: ReactNode
  /** `round` when the mark is a person's avatar rather than a picture of a product. */
  logoShape?: "square" | "round" | undefined
  control?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("px-3 py-3", className)}>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <RowMark icon={icon} logo={logo} logoShape={logoShape} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className="text-md font-medium break-words text-foreground">{title}</h3>
            {description ? (
              <ExpandableText className="text-xs leading-relaxed text-muted-foreground">
                {description}
              </ExpandableText>
            ) : null}
            {status ? <div className="pt-0.5 text-xs text-muted-foreground">{status}</div> : null}
          </div>
        </div>
        {control ? (
          <div className="flex w-full min-w-0 shrink-0 flex-wrap items-center gap-2 sm:w-auto sm:max-w-1/2 sm:justify-end">
            {control}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  )
}

/** A row's one mark: a boxed brand logo, or a bare glyph. */
function RowMark({
  icon,
  logo,
  logoShape,
}: {
  icon?: ReactNode
  logo?: ReactNode
  logoShape?: "square" | "round" | undefined
}) {
  if (logo) return <SettingsLogo shape={logoShape}>{logo}</SettingsLogo>

  if (!icon) return null

  return (
    <span className="flex h-5 w-4 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-4">
      {icon}
    </span>
  )
}

/**
 * The tile a row's brand mark sits in: one size for every logo in every settings list. `round` is
 * for a person, whose mark is an avatar rather than a picture of a product.
 */
export function SettingsLogo({
  children,
  shape = "square",
}: {
  children: ReactNode
  shape?: "square" | "round" | undefined
}) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center self-start bg-secondary text-2xs font-medium text-foreground uppercase ring-1 ring-border [&>img]:size-4 [&>svg]:size-4",
        shape === "round" ? "rounded-full" : "rounded-md",
      )}
    >
      {children}
    </span>
  )
}

/**
 * A connection's state in words, with a dot in the tone's colour: the one vocabulary settings
 * uses, so "connected" never reads "Not set" on one screen and "Not signed in" on the next.
 */
export function SettingsStatus({
  children,
  tone = "muted",
}: {
  children: ReactNode
  /** `success` for a connection that works, `warning` for one that needs the user. */
  tone?: "muted" | "success" | "warning"
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5",
        tone === "success" && "text-success",
        tone === "warning" && "text-warning",
        tone === "muted" && "text-muted-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          tone === "success" && "bg-success",
          tone === "warning" && "bg-warning",
          tone === "muted" && "bg-muted-foreground/40",
        )}
      />
      {children}
    </span>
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
