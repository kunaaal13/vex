// Separate opaque template cards keep identity, summary and the detail action together.

import type { TemplateListing } from "@vex/core/templates/template-schema"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ChevronRight } from "@/shared/ui/icons"

/** The bot's face, without a second tile inside the card. */
export function TemplateGlyph({
  template,
  size = 32,
}: {
  template: TemplateListing
  size?: number
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden"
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
        className="group flex h-full w-full items-start gap-3 rounded-xl border border-border bg-card p-4 text-start transition-colors outline-none hover:bg-hover focus-visible:focus-ring"
      >
        <TemplateGlyph template={template} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-sm leading-snug font-medium break-words text-foreground">
            {template.name}
          </span>
          <span
            className="text-md leading-relaxed break-words text-muted-foreground"
            title={template.tagline}
          >
            {template.tagline}
          </span>
          {template.source === "published" ? (
            <span className="text-xs break-words text-muted-foreground">by {template.creator}</span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}
