// Template cards, after Synara's plugin library grid items (synara apps/web/src/components/
// PluginLibrary.tsx PluginGridItem): a rounded glyph tile, a semibold name over a one-line
// description, flat rows that take the sidebar hover fill.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import type { TemplateListing } from "@kriyabot/templates/template-schema"
import { ChevronRight } from "lucide-react"

import { BotAvatar } from "@/shared/ui/bot-avatar"

/** The bot's face in Synara's 44px rounded glyph tile. */
export function TemplateGlyph({
  template,
  size = 44,
}: {
  template: TemplateListing
  size?: number
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[14px] border border-border/60 bg-background"
      style={{ width: size, height: size }}
    >
      <BotAvatar avatar={template.avatar} size={Math.round(size * 0.8)} />
    </span>
  )
}

/** One gallery entry: opens the template's details. */
export function TemplateCard({
  template,
  onOpen,
}: {
  template: TemplateListing
  onOpen: (template: TemplateListing) => void
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(template)}
        className="group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <TemplateGlyph template={template} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-sm leading-snug font-semibold text-foreground">
            {template.name}
          </span>
          <span className="truncate text-md text-muted-foreground" title={template.tagline}>
            {template.tagline}
          </span>
          <span className="truncate text-xs text-muted-foreground/80">
            {template.category} · by {template.creator}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-muted-foreground"
        />
      </button>
    </li>
  )
}
