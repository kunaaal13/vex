// Settings sections, cards and rows, after synara components/settings/SettingsPanelPrimitives.tsx
// and settingsPanelStyles.ts: a small label over one card of hairline-divided rows.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cn } from "cn"
import type { ReactNode } from "react"

import { ExpandableText } from "./expandable-text"

/** A labelled settings group: the label (with an optional action on its right) over its content. */
export function SettingsSection({
  title,
  action,
  children,
  className,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("flex flex-col gap-1.5 not-first:mt-6", className)}>
      <div className="flex min-h-7 items-center justify-between gap-2 px-1">
        <h2 className="text-md text-muted-foreground">{title}</h2>
        {action ? <div className="flex items-center gap-1.5">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}

/** The bordered card a group's rows stack in, separated by hairlines. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "divide-y divide-border overflow-hidden rounded-xl border border-border bg-foreground/2",
        className,
      )}
    >
      {children}
    </div>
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
    <div className={cn("px-3 py-2.5", className)}>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {leading ? (
            <span className="flex h-6 w-8 shrink-0 items-center justify-center text-muted-foreground [&>img]:size-4 [&>svg]:size-4">
              {leading}
            </span>
          ) : null}
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className="truncate text-md font-medium text-foreground">{title}</h3>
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

/** A dashed placeholder for "nothing here yet". */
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
        "rounded-xl border border-dashed border-border px-4 py-10 text-center text-md text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  )
}
