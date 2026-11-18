// Catalog cards for MCP servers and skills: a logo tile, a name with a one-line subtitle, and a
// footer with the status and the action.

import { cn } from "cn"
import type * as React from "react"

import { hostnameOf } from "@/shared/lib/link-chips"
import { ScrollText } from "@/shared/ui/icons"

import { LogoTile, ServiceLogo } from "./brand-logo"
import { ExpandableText } from "./expandable-text"

/** The list that lays catalog cards out two to a row from small screens up. */
export function CatalogGrid({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="catalog-grid"
      className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2", className)}
      {...props}
    />
  )
}

/**
 * One catalog entry: logo, name, subtitle and a one-line description (full text on hover), an
 * optional control beside the name, extra content, and a footer for the status and action.
 * `active` marks an item that is connected or switched on.
 */
export function CatalogCard({
  logo,
  title,
  titleClassName,
  subtitle,
  description,
  aside,
  footer,
  active = false,
  className,
  children,
}: {
  logo: React.ReactNode
  title: string
  titleClassName?: string
  subtitle?: string | null
  description?: string | null
  aside?: React.ReactNode
  footer?: React.ReactNode
  active?: boolean
  className?: string
  children?: React.ReactNode
}) {
  return (
    <li
      data-slot="catalog-card"
      data-active={active || undefined}
      className={cn(
        "flex min-w-0 flex-col rounded-xl border bg-card p-4 text-card-foreground transition-[border-color,background-color,box-shadow] duration-150 focus-within:border-border-heavy hover:border-border-heavy hover:shadow-sm/5",
        // Neutral: state shows in the footer, not as a tint.
        "border-border",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <LogoTile>{logo}</LogoTile>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className={cn("truncate text-sm font-medium", titleClassName)} title={title}>
            {title}
          </span>
          {subtitle ? (
            <span className="truncate text-xs text-muted-foreground" title={subtitle}>
              {subtitle}
            </span>
          ) : null}
        </div>
        {aside ? <div className="flex shrink-0 items-center gap-1">{aside}</div> : null}
      </div>
      {description ? (
        <ExpandableText lines={2} className="mt-3 text-xs text-muted-foreground">
          {description}
        </ExpandableText>
      ) : null}
      {children}
      {footer ? (
        <div className="mt-auto pt-4">
          <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
            {footer}
          </div>
        </div>
      ) : null}
    </li>
  )
}

/** Source labels stored by current and older releases for the skills Vex provides. */
const BUNDLED_SOURCES = new Set(["Kriya", "Kriyabot", "Vex"])

/** Where a skill came from, as a card subtitle. */
export function skillOrigin(source: string | null): string | null {
  if (!source) return null

  if (BUNDLED_SOURCES.has(source)) return "From Vex"

  return `From ${hostnameOf(source) ?? source}`
}

/** A skill's logo: the mark or favicon of the site it was imported from, else a scroll. */
export function SkillLogo({ source }: { source: string | null }) {
  const host = source ? hostnameOf(source) : null

  if (!source || !host) {
    return <ScrollText aria-hidden="true" className="size-4 shrink-0 text-skill" />
  }

  // Raw SKILL.md links live on GitHub's content host, which has no mark of its own.
  const name = host.endsWith("githubusercontent.com") ? "github" : host.replace(/^www\./, "")

  return <ServiceLogo name={name} url={source} />
}
