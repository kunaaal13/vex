// Template cards: the bot's face in a round tile, its name over a short description, flat rows that
// take the hover wash.

import type { TemplateListing } from "@vex/core/templates/template-schema"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ChevronRight } from "@/shared/ui/icons"

/** The bot's face in a round tile, the size of a settings row's mark (32px). */
export function TemplateGlyph({
  template,
  size = 32,
}: {
  template: TemplateListing
  size?: number
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center self-start overflow-hidden rounded-full bg-secondary ring-1 ring-border"
      style={{ width: size, height: size }}
    >
      {template.hasAvatarPreview !== false ? (
        <BotAvatar avatar={template.avatar} size={Math.round(size * 0.8)} />
      ) : null}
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
        className="group flex w-full items-center gap-3 rounded-lg px-3 py-3 text-start transition-colors outline-none hover:bg-hover focus-visible:focus-ring"
      >
        <TemplateGlyph template={template} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span
            className="truncate text-md leading-snug font-medium text-foreground"
            title={template.name}
          >
            {template.name}
          </span>
          <span
            className="truncate text-md leading-snug text-muted-foreground sm:line-clamp-2 sm:min-h-9"
            title={template.tagline}
          >
            {template.tagline}
          </span>
          {template.source === "published" ? (
            <span className="truncate text-xs text-muted-foreground">by {template.creator}</span>
          ) : null}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
        />
      </button>
    </li>
  )
}
