// A skill's provenance: where it came from in words, and the mark of that site.

import { hostnameOf } from "@/shared/lib/link-chips"
import { ScrollText } from "@/shared/ui/icons"

import { ServiceLogo } from "./brand-logo"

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
