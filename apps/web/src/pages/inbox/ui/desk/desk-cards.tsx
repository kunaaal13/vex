import { cardNeedsUser, isShowing } from "@kriyabot/chat/desk"
import { snoozePresets } from "@kriyabot/chat/inbox-lifecycle"
import type { DeskAction, DeskCard } from "@kriyabot/protocol/desk"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { AlarmClock, MessageSquareText, X } from "lucide-react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { SiteFavicon } from "@/shared/ui/link-chip"
import { Markdown } from "@/shared/ui/markdown"

import { wakeTime } from "../../model/inbox-actions"

/**
 * The Desk inside Inbox: findings bots posted with `desk_post`, newest first. `needsOnly` keeps
 * the cards that offer actions (the Needs you filter).
 */
export function DeskCards({ now, needsOnly }: { now: number; needsOnly: boolean }) {
  const { userId } = useHubActions()
  const desk = useQuery(hubQueries.desk(userId))

  const cards = (desk.data ?? []).filter((card) =>
    needsOnly ? cardNeedsUser(card, now) : isShowing(card, now),
  )

  if (cards.length === 0) return null

  return (
    <section className="grid gap-2" aria-label="From your bots">
      <h2 className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
        From your bots
        <span className="tabular-nums opacity-70">{cards.length}</span>
      </h2>
      <ul className="grid gap-2">
        {cards.map((card) => (
          <DeskCardView key={card.id} card={card} now={now} />
        ))}
      </ul>
    </section>
  )
}

/** One card: who and when, the finding, its sources, its actions, and snooze / dismiss. */
function DeskCardView({ card, now }: { card: DeskCard; now: number }) {
  const { userId, actions } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const navigate = useNavigate()

  const act = useActionMutation({
    mutationFn: (action: DeskAction) =>
      actions.actOnDeskCard({ cardId: card.id, actionId: action.id }),
    loadingMessage: "Starting…",
    successMessage: (result) =>
      result.turnId === null ? "Queued in the bot's chat" : "Started in the bot's chat",
    successAction: (result) => ({
      label: "Open chat",
      onClick: () =>
        void navigate({
          to: "/bots/$botId",
          params: { botId: result.botId },
          search: { thread: result.threadId },
        }),
    }),
    errorMessage: "Could not start this action",
  })
  const update = useActionMutation({
    mutationFn: actions.updateDeskCard,
    errorMessage: "Could not update this card",
  })

  const bot = bots.data?.find((candidate) => candidate.id === card.botId)
  const busy = act.isPending || update.isPending
  const needs = card.actions.length > 0

  return (
    <li
      className={cn(
        "grid gap-2.5 rounded-xl border p-3",
        needs ? "border-warning/40 bg-warning/5" : "bg-card",
      )}
    >
      <div className="flex items-start gap-3">
        {bot ? <BotAvatar avatar={bot.avatar} size={28} /> : <span className="block size-7" />}
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="text-md font-medium">{card.title}</p>
          <p className="text-xs text-muted-foreground">
            <span className="text-foreground/80">{bot?.name ?? "A bot"}</span> · {card.why}
          </p>
        </div>
        <time
          dateTime={new Date(card.createdAt).toISOString()}
          className="shrink-0 text-2xs text-muted-foreground tabular-nums"
        >
          {new Date(card.createdAt).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </time>
      </div>
      <Markdown text={card.found} className="text-sm" />
      {card.sources.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Sources">
          {card.sources.map((source) => (
            <li key={source.url}>
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs hover:bg-secondary"
              >
                <SiteFavicon url={source.url} className="size-3" />
                {source.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {card.actions.map((action) =>
        action.preview ? (
          <details key={`p${action.id}`} className="rounded-md bg-chat-code-surface px-3 py-2">
            <summary className="cursor-pointer text-xs text-muted-foreground">
              Draft for “{action.label}”
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto text-2xs whitespace-pre-wrap">
              {action.preview}
            </pre>
          </details>
        ) : null,
      )}
      <div className="flex flex-wrap items-center gap-2">
        {card.actions.map((action, index) => (
          <Button
            key={action.id}
            size="sm"
            variant={index === 0 ? "default" : "outline"}
            disabled={busy}
            onClick={() => act.mutate(action)}
          >
            {action.label}
          </Button>
        ))}
        <span className="ml-auto flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Open chat"
            title="Open chat"
            render={
              <Link
                to="/bots/$botId"
                params={{ botId: card.botId }}
                search={{ thread: card.threadId }}
              />
            }
          >
            <MessageSquareText aria-hidden="true" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  disabled={busy}
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Snooze"
                  title="Snooze"
                />
              }
            >
              <AlarmClock aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {snoozePresets(new Date(now)).map((preset) => (
                <DropdownMenuItem
                  key={preset.id}
                  onSelect={() =>
                    update.mutate({ type: "snooze", cardId: card.id, until: preset.until })
                  }
                >
                  {preset.label}
                  <DropdownMenuShortcut className="tracking-normal">
                    {wakeTime(preset.until)}
                  </DropdownMenuShortcut>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss"
            title="Dismiss"
            disabled={busy}
            onClick={() => update.mutate({ type: "dismiss", cardId: card.id })}
          >
            <X aria-hidden="true" />
          </Button>
        </span>
      </div>
    </li>
  )
}
