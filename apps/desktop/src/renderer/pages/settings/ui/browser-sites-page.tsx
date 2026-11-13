import type { Bot, BrowserSite } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { Empty, EmptyDescription } from "@/shared/ui/empty"
import { Globe } from "@/shared/ui/icons"
import { SiteFavicon } from "@/shared/ui/link-chip"
import { Switch } from "@/shared/ui/switch"

import { SettingsHeader } from "./settings-layout"

/**
 * Browser sign-ins: sites a bot's browser was signed in to during a handoff, kept sealed in the
 * hub. Each lists the bots whose new tabs start signed in there.
 */
export function BrowserSitesPage() {
  const { userId } = useHubActions()
  const list = useQuery(hubQueries.browserSites(userId))
  const roster = useQuery(hubQueries.bots(userId))

  const sites = list.data ?? null
  const bots = (roster.data ?? []).filter((bot) => bot.kind === "bot")
  const failure = list.error ?? roster.error
  const error = failure ? errorMessage(failure, "Could not load sign-ins. Try again.") : null

  return (
    <>
      <SettingsHeader
        title="Browser sign-ins"
        description="When you sign in to a site in a bot's browser, Kriya keeps that sign-in, encrypted, so the bot's next tabs start signed in. Choose which bots may use each one."
      />
      <div className="grid gap-3">
        {sites === null && !error ? (
          <Delayed>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </Delayed>
        ) : null}
        {sites?.length === 0 ? (
          <Empty>
            <EmptyDescription>
              No saved sign-ins yet. When a bot asks you to take over its browser and you sign in,
              the site shows up here.
            </EmptyDescription>
          </Empty>
        ) : null}
        {sites && sites.length > 0 ? (
          <ul className="divide-y rounded-xl border">
            {sites.map((site) => (
              <SiteRow key={site.site} site={site} bots={bots} />
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </>
  )
}

/** One saved site: when it was saved, a switch per bot, and Forget. */
function SiteRow({ site, bots }: { site: BrowserSite; bots: readonly Bot[] }) {
  const alert = useAlert()
  const { actions } = useHubActions()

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
  const savedBy = bots.find((bot) => bot.id === site.savedByBotId)?.name ?? "a deleted bot"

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
      confirmLabel: "Forget",
    })

    if (!remove) return

    forget.mutate()
  }

  return (
    <li className="grid gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-3">
          <SiteFavicon url={`https://${site.site}`} className="size-4 shrink-0" />
          <span className="grid min-w-0 gap-0.5">
            <span className="truncate text-sm font-medium">{site.site}</span>
            <span className="text-xs text-muted-foreground">
              Saved by {savedBy} on {new Date(site.savedAt).toLocaleDateString()} · last used{" "}
              {new Date(site.refreshedAt).toLocaleString()}
            </span>
          </span>
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={forget.isPending}
          onClick={() => void onForget()}
        >
          Forget
        </Button>
      </div>
      {bots.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2" aria-label={`Bots signed in to ${site.site}`}>
          {bots.map((bot) => (
            <li key={bot.id} className="flex items-center justify-between gap-3 text-sm">
              <label htmlFor={`site-${site.site}-${bot.id}`} className="truncate">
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
      ) : (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Globe className="size-3.5" aria-hidden="true" />
          No bots yet.
        </p>
      )}
    </li>
  )
}
