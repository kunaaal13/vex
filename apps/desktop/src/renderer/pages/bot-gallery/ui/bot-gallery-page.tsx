// The gallery keeps search and categories above separate, readable template cards.

import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import type { TemplateListing } from "@vex/core/templates/template-schema"
import { cn } from "cn"
import { useDeferredValue, useEffect, useMemo } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { SearchIcon } from "@/shared/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/shared/ui/input-group"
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
        "inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border border-border px-3 text-md transition-colors outline-none focus-visible:focus-ring",
        active
          ? "bg-secondary text-foreground"
          : "bg-background text-muted-foreground hover:bg-hover hover:text-foreground",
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
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_75%_65%_at_50%_42%,#000_30%,transparent_78%)]" />
      <div className="relative mx-auto grid w-full max-w-3xl gap-6 px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-xl leading-snug font-medium text-foreground">
            Bot gallery
          </h1>
          <Button variant="secondary" render={<Link to="/bots/new" />}>
            Create bot
          </Button>
        </header>

        <div className="grid gap-3">
          <InputGroup className="bg-control shadow-none">
            <InputGroupAddon>
              <InputGroupText>
                <SearchIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              </InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search templates"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search bots"
            />
          </InputGroup>
          <fieldset aria-label="Template categories" className="flex min-w-0 flex-wrap gap-2">
            {tabs.map((name) => (
              <TabPill key={name} label={name} active={tab === name} onClick={() => setTab(name)} />
            ))}
          </fieldset>
        </div>

        <div>
          {catalog.isError ? (
            <div
              role="alert"
              className="mb-6 grid justify-items-start gap-3 rounded-xl border border-border bg-card p-4"
            >
              <p className="text-md text-muted-foreground">
                {templates === null
                  ? "Could not load the gallery. Try again."
                  : "Could not refresh the gallery. Showing saved templates."}
              </p>
              <Button
                variant="secondary"
                disabled={catalog.isFetching}
                onClick={() => void catalog.refetch()}
              >
                {catalog.isFetching ? "Retrying…" : "Try again"}
              </Button>
            </div>
          ) : null}
          {!catalog.isError && templates === null ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <output className="sr-only">Loading templates…</output>
              {SKELETON_ROWS.map((key) => (
                <Skeleton key={key} aria-hidden="true" className="h-[68px] w-full rounded-xl" />
              ))}
            </div>
          ) : null}
          {templates !== null && shown.length === 0 ? (
            <SettingsEmptyState>
              <p>
                {query || tab !== "All"
                  ? "No bots match these filters."
                  : "No templates are available yet."}
              </p>
              {query || tab !== "All" ? (
                <Button
                  variant="link"
                  className="text-foreground underline"
                  onClick={() =>
                    void navigate({
                      search: (previous) => ({ ...previous, q: "", category: "All" }),
                      replace: true,
                    })
                  }
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  variant="link"
                  className="text-foreground underline"
                  render={<Link to="/bots/new" />}
                >
                  Create a bot
                </Button>
              )}
            </SettingsEmptyState>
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
