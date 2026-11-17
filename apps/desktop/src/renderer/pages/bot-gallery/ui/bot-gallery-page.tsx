// The bot gallery: one column with a centred header, the search, quiet category pills, then sections
// of flat two-column rows and a quiet line pointing to a bot from scratch.

import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { errorMessage } from "@vex/core/shared/errors"
import type { TemplateListing } from "@vex/core/templates/template-schema"
import { cn } from "cn"
import { useDeferredValue, useEffect, useMemo } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { SearchIcon } from "@/shared/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/shared/ui/input-group"
import { PageHeader } from "@/shared/ui/page-header"
import { SettingsEmptyState, SettingsSection } from "@/shared/ui/settings-panel"
import { Skeleton } from "@/shared/ui/skeleton"

import { filterTemplates, GALLERY_TABS, type GalleryTab } from "../model/gallery-filter"
import { TemplateCard } from "./template-card"
import { TemplateDialog } from "./template-dialog"

const galleryRoute = getRouteApi("/_authed/bots/gallery")

const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f"]

/** One quiet category pill under the search; the selected one takes the secondary fill. */
function TabPill({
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
        "inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border border-border/70 px-3 text-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "bg-secondary text-foreground"
          : "text-muted-foreground hover:border-foreground/20 hover:bg-hover hover:text-foreground",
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
    <SettingsSection title={title}>
      <ul className="-mx-2 grid grid-cols-1 sm:grid-cols-2">
        {templates.map((template) => (
          <TemplateCard key={template.id} template={template} onOpen={onOpen} />
        ))}
      </ul>
    </SettingsSection>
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
  const tabs = useMemo(
    () =>
      GALLERY_TABS.filter(
        (name) => name === "All" || templates?.some((item) => item.category === name),
      ),
    [templates],
  )

  useEffect(() => {
    if (templates !== null && !tabs.includes(tab))
      void navigate({ search: (previous) => ({ ...previous, category: "All" }) })
  }, [navigate, tab, tabs, templates])

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <PageHeader
          className="mb-2"
          title="Bot gallery"
          action={
            <Button variant="outline" render={<Link to="/bots/new" />}>
              Create bot
            </Button>
          }
        />

        <div className="grid gap-3">
          <InputGroup className="rounded-xl bg-background/70 shadow-xs">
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
          <div className="flex flex-wrap gap-2">
            {tabs.map((name) => (
              <TabPill key={name} label={name} active={tab === name} onClick={() => setTab(name)} />
            ))}
          </div>
        </div>

        <div>
          {error ? <SettingsEmptyState>{error}</SettingsEmptyState> : null}
          {!error && templates === null ? (
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {SKELETON_ROWS.map((key) => (
                <Skeleton key={key} className="h-[68px] w-full rounded-xl" />
              ))}
            </div>
          ) : null}
          {templates !== null && shown.length === 0 ? (
            <SettingsEmptyState>No bots match. Try another word or category.</SettingsEmptyState>
          ) : null}
          <TemplateSection title="From Vex" templates={builtIn} onOpen={setOpen} />
          <TemplateSection title="Shared by people here" templates={published} onOpen={setOpen} />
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
