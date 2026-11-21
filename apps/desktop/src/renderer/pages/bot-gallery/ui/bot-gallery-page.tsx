// The bot gallery: one column with the header, the search, a category filter, then sections of flat
// two-column rows.

import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import type { TemplateListing } from "@vex/core/templates/template-schema"
import { errorMessage } from "@vex/core/utils/errors"
import { cn } from "cn"
import { useDeferredValue, useEffect, useMemo } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { SearchIcon } from "@/shared/ui/icons"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/shared/ui/input-group"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader } from "@/shared/ui/page-header"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SettingsSection } from "@/shared/ui/settings-panel"
import { Skeleton } from "@/shared/ui/skeleton"
import { EmptyState, ErrorState } from "@/shared/ui/state-view"

import { filterTemplates, GALLERY_TABS, type GalleryTab } from "../model/gallery-filter"
import { TemplateCard } from "./template-card"
import { TemplateDialog } from "./template-dialog"

const galleryRoute = getRouteApi("/_authed/bots/gallery")

const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f"]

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
      <ul className="-mx-3 grid grid-cols-1 sm:grid-cols-2">
        {templates.map((template) => (
          <TemplateCard key={template.id} template={template} onOpen={onOpen} />
        ))}
      </ul>
    </SettingsSection>
  )
}

/** No template matches: name the search and offer a way out, or widen the category. */
function NoMatch({
  query,
  onClearSearch,
  onShowAll,
}: {
  query: string
  onClearSearch: () => void
  onShowAll: () => void
}) {
  if (query.trim()) {
    return (
      <EmptyState
        title={`No bots match “${query.trim()}”.`}
        action={
          <Button variant="outline" size="sm" onClick={onClearSearch}>
            Clear search
          </Button>
        }
      />
    )
  }

  return (
    <EmptyState
      title="No bots in this category yet."
      action={
        <Button variant="outline" size="sm" onClick={onShowAll}>
          Show all bots
        </Button>
      }
    />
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
      <PageBody className="grid gap-6">
        <PageHeader
          spaceAfter="grid"
          title="Bot gallery"
          action={
            <Button variant="outline" render={<Link to="/bots/new" />}>
              New bot
            </Button>
          }
        />

        <div className="grid gap-3">
          <InputGroup>
            <InputGroupAddon>
              <InputGroupText>
                <SearchIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              </InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search bots"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search bots"
            />
          </InputGroup>
          <SegmentedControl
            aria-label="Category"
            value={tab}
            className="h-auto max-w-full flex-wrap justify-self-start"
            onValueChange={(next) => {
              const category = tabs.find((name) => name === next)

              if (category) setTab(category)
            }}
          >
            {tabs.map((name) => (
              <SegmentedControlItem key={name} value={name}>
                {name}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>

        <div>
          {templates === null && catalog.error ? (
            <ErrorState
              message={errorMessage(catalog.error, "Couldn't load the gallery.")}
              onRetry={() => void catalog.refetch()}
              retrying={catalog.isRefetching}
            />
          ) : null}
          {templates === null && !catalog.error ? (
            <Delayed>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2" aria-hidden="true">
                {SKELETON_ROWS.map((key) => (
                  <Skeleton key={key} className="h-17 w-full rounded-lg" />
                ))}
              </div>
            </Delayed>
          ) : null}
          {templates !== null && shown.length === 0 ? (
            <NoMatch
              query={deferredQuery}
              onClearSearch={() => setQuery("")}
              onShowAll={() => setTab("All")}
            />
          ) : null}
          <TemplateSection title="From Vex" templates={builtIn} onOpen={setOpen} />
          <TemplateSection title="Shared by people here" templates={published} onOpen={setOpen} />
        </div>
      </PageBody>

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
