// The bot gallery, after Synara's plugin library (synara apps/web/src/components/PluginLibrary.tsx):
// underline tabs in a top strip, a centred hero and search, then sections of flat two-column rows.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { errorMessage } from "@kriyabot/shared/errors"
import type { TemplateListing } from "@kriyabot/templates/template-schema"
import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { cn } from "cn"
import { Plus, SearchIcon } from "lucide-react"
import { useDeferredValue } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/shared/ui/input-group"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"
import { Skeleton } from "@/shared/ui/skeleton"

import { filterTemplates, GALLERY_TABS, type GalleryTab } from "../model/gallery-filter"
import { TemplateCard } from "./template-card"
import { TemplateDialog } from "./template-dialog"

const galleryRoute = getRouteApi("/_authed/bots/gallery")

const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f"]

/** One underline tab in the top strip. */
function TabButton({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-10 shrink-0 items-center border-b-2 px-1 text-sm font-medium transition-colors",
        active
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground/80",
      )}
    >
      {label}
    </button>
  )
}

/** A titled run of template rows, two to a row from small screens up. */
function TemplateSection({
  title,
  templates,
  onOpen,
}: {
  title: string
  templates: readonly TemplateListing[]
  onOpen: (template: TemplateListing) => void
}) {
  if (templates.length === 0) return null

  return (
    <section aria-label={title}>
      <h2 className="px-3 pt-2 pb-1 font-display text-[15px] font-semibold text-foreground">
        {title}
      </h2>
      <ul className="grid grid-cols-1 sm:grid-cols-2">
        {templates.map((template) => (
          <TemplateCard key={template.id} template={template} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  )
}

/** Browse bot templates by category, search them, and add one as a new bot. */
export function BotGalleryPage() {
  const { userId } = useHubActions()

  const catalog = useQuery(hubQueries.templates(userId))

  const templates = catalog.data ?? null

  const error = catalog.error ? errorMessage(catalog.error, "Could not load the gallery") : null

  const { category: tab, q: query, template: templateId } = galleryRoute.useSearch()

  const navigate = galleryRoute.useNavigate()

  const open = templates?.find((template) => template.id === templateId) ?? null

  const deferredQuery = useDeferredValue(query)

  const setTab = (category: GalleryTab) =>
    void navigate({ search: (previous) => ({ ...previous, category }) })

  const setQuery = (q: string) =>
    void navigate({ search: (previous) => ({ ...previous, q }), replace: true })

  const setOpen = (template: TemplateListing | null) =>
    void navigate({ search: (previous) => ({ ...previous, template: template?.id }) })

  const shown = filterTemplates(templates ?? [], tab, deferredQuery)

  const builtIn = shown.filter((template) => template.source === "builtin")

  const published = shown.filter((template) => template.source === "published")

  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-4 overflow-x-auto border-b border-border px-4 sm:px-6">
        {GALLERY_TABS.map((name) => (
          <TabButton key={name} label={name} active={tab === name} onClick={() => setTab(name)} />
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-6 pt-10 pb-6 text-center">
          <h1 className="font-display text-[28px] font-semibold tracking-[-0.02em] text-foreground">
            Bot gallery
          </h1>
          <p className="mt-1 text-md text-muted-foreground">
            Add a ready-made bot, then make it yours in its settings.
          </p>
        </div>

        <div className="mx-auto flex max-w-2xl items-center gap-2 px-6 pb-6">
          <InputGroup className="flex-1 rounded-xl bg-background/70 shadow-xs">
            <InputGroupAddon>
              <InputGroupText>
                <SearchIcon aria-hidden="true" className="size-4 text-muted-foreground/60" />
              </InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search templates"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search bots"
            />
          </InputGroup>
          <Button variant="outline" render={<Link to="/" />}>
            <Plus aria-hidden="true" />
            From scratch
          </Button>
        </div>

        <div className="mx-auto max-w-5xl px-3 pb-10 sm:px-5">
          {error ? <SettingsEmptyState>{error}</SettingsEmptyState> : null}
          {!error && templates === null ? (
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {SKELETON_ROWS.map((key) => (
                <Skeleton key={key} className="h-[68px] w-full rounded-xl" />
              ))}
            </div>
          ) : null}
          {templates !== null && shown.length === 0 ? (
            <SettingsEmptyState>
              No bots match. Try another word or category, or start one from scratch.
            </SettingsEmptyState>
          ) : null}
          <div className="space-y-6">
            <TemplateSection title="From Kriya" templates={builtIn} onOpen={setOpen} />
            <TemplateSection title="Shared by people here" templates={published} onOpen={setOpen} />
          </div>
        </div>
      </div>

      <TemplateDialog
        template={open}
        onOpenChange={(next) => {
          if (!next) setOpen(null)
        }}
        onUnpublished={() => setOpen(null)}
      />
    </main>
  )
}
