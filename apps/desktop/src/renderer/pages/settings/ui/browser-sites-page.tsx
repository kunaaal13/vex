import { useQuery } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import type { BrowserSite } from "@vex/core/browser/schema"
import { errorMessage } from "@vex/core/utils/errors"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useNow } from "@/shared/hooks/use-now"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Globe } from "@/shared/ui/icons"
import { SiteFavicon } from "@/shared/ui/link-chip"
import { PageHeader } from "@/shared/ui/page-header"
import { SettingsList, SettingsLogo } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { Switch } from "@/shared/ui/switch"

import { exactTime, timeAgo } from "../model/relative-time"

/**
 * Browser sign-ins: sites a bot's browser was signed in to during a handoff, kept sealed in the
 * hub. Each lists the bots whose new tabs start signed in there.
 */
export function BrowserSitesPage() {
  const { userId } = useHubActions()
  const list = useQuery(hubQueries.browserSites(userId))
  const roster = useQuery(hubQueries.bots(userId))

  const sites = list.data ?? null
  const bots = roster.data?.filter((bot) => bot.kind === "bot") ?? null

  return (
    <>
      <PageHeader
        title="Browser sign-ins"
        description="Sites your bots stay signed in to. You sign in once while taking over a bot's browser, and it is kept here."
      />
      <div className="grid gap-3">
        {sites === null && !list.isError ? <LoadingState>Loading sign-ins…</LoadingState> : null}
        {sites === null && list.isError ? (
          <ErrorState
            message="Couldn't load sign-ins."
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : null}
        {sites?.length === 0 ? (
          <EmptyState
            title="No sign-ins yet"
            description="Sites you sign in to while taking over a bot's browser show up here."
          />
        ) : null}
        {sites && sites.length > 0 ? (
          <SettingsList>
            {sites.map((site) => (
              <SiteRow key={site.site} site={site} bots={bots} accessLoading={roster.isPending} />
            ))}
          </SettingsList>
        ) : null}
        {roster.isError ? (
          <ErrorState
            message="Couldn't load which bots use these sign-ins."
            onRetry={() => void roster.refetch()}
            retrying={roster.isFetching}
          />
        ) : null}
      </div>
    </>
  )
}

function accessSummary(count: number | null, loading: boolean): string {
  if (count === null) return loading ? "Loading bot access…" : "Bot access unavailable"

  if (count === 0) return "No bots have access"

  return count === 1 ? "1 bot has access" : `${count} bots have access`
}

/** One saved site: when it was saved, a switch per bot, and Forget. */
function SiteRow({
  site,
  bots,
  accessLoading,
}: {
  site: BrowserSite
  bots: readonly Bot[] | null
  accessLoading: boolean
}) {
  const alert = useAlert()
  const { actions } = useHubActions()
  const now = useNow(60_000)

  const share = useActionMutation({
    mutationFn: (botIds: number[]) => actions.setBrowserSiteBots(site.site, botIds),
    errorMessage: "Could not change which bots use this sign-in",
  })

  const forget = useActionMutation({
    mutationFn: () => actions.forgetBrowserSite(site.site),
    loadingMessage: "Forgetting sign-in…",
    successMessage: "Sign-in forgotten",
    errorMessage: "Could not forget this sign-in",
  })

  const allowed = new Set(site.botIds)
  const allowedCount = bots ? bots.filter((bot) => allowed.has(bot.id)).length : null
  const savedBy = bots?.find((bot) => bot.id === site.savedByBotId)?.name

  const toggle = (botId: number, on: boolean) => {
    const next = on ? [...allowed, botId] : [...allowed].filter((id) => id !== botId)

    share.mutate(next)
  }

  async function onForget() {
    const remove = await alert.confirm({
      title: `Forget the sign-in for ${site.site}?`,
      description:
        "Bots open it signed out from now on. Tabs open right now keep it until they close.",
      destructive: true,
      confirmLabel: "Forget sign-in",
    })

    if (!remove) return

    forget.mutate()
  }

  return (
    <li>
      <details className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 p-4 outline-none hover:bg-hover focus-visible:focus-ring-inset [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-3">
            <SettingsLogo>
              <SiteFavicon url={`https://${site.site}`} />
            </SettingsLogo>
            <span className="grid min-w-0 gap-0.5">
              <span className="text-md font-medium break-all">{site.site}</span>
              <span className="text-xs text-muted-foreground">
                {accessSummary(allowedCount, accessLoading)}
              </span>
            </span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground group-open:hidden">Manage</span>
          <span className="hidden shrink-0 text-xs text-muted-foreground group-open:block">
            Close
          </span>
        </summary>
        <div className="grid gap-3 px-3 pb-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground tabular-nums">
              Saved {savedBy ? `by ${savedBy} ` : ""}on{" "}
              {new Date(site.savedAt).toLocaleDateString()} · last used{" "}
              <time
                dateTime={new Date(site.refreshedAt).toISOString()}
                title={exactTime(site.refreshedAt)}
              >
                {timeAgo(site.refreshedAt, now)}
              </time>
            </p>
            <Button
              size="sm"
              variant="ghost"
              disabled={forget.isPending}
              onClick={() => void onForget()}
            >
              Forget…
            </Button>
          </div>
          {bots && bots.length > 0 ? (
            <ul className="grid gap-2 sm:grid-cols-2" aria-label={`Bots signed in to ${site.site}`}>
              {bots.map((bot) => (
                <li key={bot.id} className="flex items-center justify-between gap-3 text-sm">
                  <label
                    htmlFor={`site-${site.site}-${bot.id}`}
                    className="truncate"
                    title={bot.name}
                  >
                    {bot.name}
                  </label>
                  <Switch
                    id={`site-${site.site}-${bot.id}`}
                    checked={allowed.has(bot.id)}
                    disabled={share.isPending}
                    onCheckedChange={(on) => toggle(bot.id, on)}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {bots && bots.length === 0 ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Globe className="size-3.5" aria-hidden="true" />
              No bots yet.
            </p>
          ) : null}
        </div>
      </details>
    </li>
  )
}
