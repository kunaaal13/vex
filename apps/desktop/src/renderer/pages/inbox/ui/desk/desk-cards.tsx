import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { DeskAction, DeskCard } from "@vex/core/desk/schema"
import { snoozePresets } from "@vex/core/inbox/lifecycle"
import { cn } from "cn"
import { type ReactNode, useId, useRef, useState } from "react"

import { useFocusWithin } from "@/shared/hooks/use-focus-within"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { ROVING_ITEM } from "@/shared/hooks/use-roving-focus"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { AlarmClock, ChevronDown, CornerDownRight, MessageSquareText, X } from "@/shared/ui/icons"
import { Kbd } from "@/shared/ui/kbd"
import { SiteFavicon } from "@/shared/ui/link-chip"
import { Markdown } from "@/shared/ui/markdown"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ago } from "../../model/ago"
import { wakeTime } from "../../model/inbox-actions"
import type { useDeskActions } from "../../model/use-desk-actions"

interface DeskActions {
  act: Pick<ReturnType<typeof useDeskActions>["act"], "isPending" | "mutate">
  update: Pick<ReturnType<typeof useDeskActions>["update"], "isPending" | "mutate">
}

/** Drafts longer than this many lines (or characters) start folded, with "Show all". */
const DRAFT_LINES = 4

const DRAFT_CHARS = 280

/** What a focused card's keys do; `act` only when the card has a main action. */
interface CardKeys {
  act?: () => void
  snooze: () => void
  dismiss: () => void
  open: () => void
}

/** Keys a focused card answers to: `a` (main action), `s` (snooze), `x` (dismiss), `o` (chat). */
function useCardKeys(active: boolean, keys: CardKeys) {
  useHotkey("a", () => keys.act?.(), { enabled: active && Boolean(keys.act) })
  useHotkey("s", keys.snooze, { enabled: active })
  useHotkey("x", keys.dismiss, { enabled: active })
  useHotkey("o", keys.open, { enabled: active })
}

/**
 * A card that offers to do something: who and why, what the bot found, the draft it will send,
 * and its actions. Long drafts start folded to a few lines; "Show all" reads the rest.
 */
export function DeskTask({
  card,
  bot,
  now,
  desk,
  onOpenChat,
}: {
  card: DeskCard
  bot: Bot | undefined
  now: number
  desk: DeskActions
  onOpenChat: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  const active = useFocusWithin(ref)

  const [primary, ...others] = card.actions
  const decision = Boolean(primary?.decision)
  const drafts = card.actions.filter((action) => action.preview)
  const busy = desk.act.isPending || desk.update.isPending
  const snoozeUntil = snoozePresets(new Date(now))[0]?.until ?? now + 3 * 60 * 60_000

  const run = (action: DeskAction) => {
    if (busy) return

    desk.act.mutate({ card, action })
  }
  const snooze = (until: number) => desk.update.mutate({ type: "snooze", cardId: card.id, until })
  const dismiss = () => desk.update.mutate({ type: "dismiss", cardId: card.id })

  const keys: CardKeys = { snooze: () => snooze(snoozeUntil), dismiss, open: onOpenChat }

  // A structured card acts from its own choice buttons; only a legacy card gets the implicit A.
  if (!decision && primary) keys.act = () => run(primary)

  useCardKeys(active, keys)

  return (
    <article
      ref={ref}
      aria-label={`${bot?.name ?? "A bot"}: ${card.title}`}
      aria-busy={busy}
      className="group/card relative grid gap-3 p-3"
    >
      <CardHeader card={card} bot={bot} now={now} active={active}>
        <CardTools card={card} now={now} busy={busy} onSnooze={snooze} onDismiss={dismiss} />
      </CardHeader>
      <div className="grid min-w-0 gap-2 sm:ps-10">
        <Markdown text={card.found} className="text-md text-foreground" />
        {drafts.map((action) => (
          <Draft key={action.id} action={action} />
        ))}
        {decision ? (
          <div className="grid gap-3">
            <CardSources sources={card.sources} />
            <ul className="grid w-full gap-2" aria-label="Choices">
              {card.actions.map((action) => (
                <li key={action.id} className="min-w-0">
                  <DecisionChoice action={action} busy={busy} onChoose={run} />
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <CardSources sources={card.sources} />
            <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">
              <KeyHints
                active={active}
                hints={[
                  ["S", "snooze"],
                  ["X", "dismiss"],
                  ["O", "chat"],
                ]}
              />
              {others.map((action) => (
                <Button
                  key={action.id}
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => run(action)}
                  className="h-auto min-h-8 whitespace-normal"
                >
                  {action.label}
                </Button>
              ))}
              {primary ? (
                <Button
                  {...{ [ROVING_ITEM]: "" }}
                  size="sm"
                  disabled={busy}
                  onClick={() => run(primary)}
                  className="h-auto min-h-8 whitespace-normal"
                >
                  {primary.label}
                  <Kbd className="ms-0.5 h-4 min-w-4 bg-primary-foreground/15 text-2xs text-primary-foreground">
                    A
                  </Kbd>
                </Button>
              ) : null}
            </div>
          </footer>
        )}
      </div>
    </article>
  )
}

/** The choice, its impact, and the reason if the bot recommends it. */
function DecisionChoice({
  action,
  busy,
  onChoose,
}: {
  action: DeskAction
  busy: boolean
  onChoose: (action: DeskAction) => void
}) {
  const id = useId()
  const recommendation = action.decision?.recommendation

  return (
    <Button
      {...{ [ROVING_ITEM]: "" }}
      variant="outline"
      disabled={busy}
      onClick={() => onChoose(action)}
      aria-labelledby={`${id}-label`}
      aria-describedby={`${id}-impact${recommendation ? ` ${id}-recommendation` : ""}`}
      className="h-auto min-h-11 w-full flex-col items-start justify-start gap-0.5 rounded-md px-3 py-2 text-left wrap-anywhere whitespace-normal"
    >
      <span id={`${id}-label`} className="text-md font-medium">
        {action.label}
      </span>
      <span id={`${id}-impact`} className="text-md leading-snug text-muted-foreground">
        {action.prompt}
      </span>
      {recommendation ? (
        <span id={`${id}-recommendation`} className="text-xs leading-snug text-muted-foreground">
          <span className="font-medium">Recommended.</span> {recommendation}
        </span>
      ) : null}
    </Button>
  )
}

/**
 * A finding with nothing to do: one line until opened, then what the bot found and its sources.
 * Enter or a click opens it.
 */
export function DeskNote({
  card,
  bot,
  now,
  desk,
  onOpenChat,
}: {
  card: DeskCard
  bot: Bot | undefined
  now: number
  desk: DeskActions
  onOpenChat: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  const active = useFocusWithin(ref)
  const [open, setOpen] = useState(false)

  const busy = desk.update.isPending
  const snoozeUntil = snoozePresets(new Date(now))[0]?.until ?? now + 3 * 60 * 60_000

  const snooze = (until: number) => desk.update.mutate({ type: "snooze", cardId: card.id, until })
  const dismiss = () => desk.update.mutate({ type: "dismiss", cardId: card.id })

  useCardKeys(active, { snooze: () => snooze(snoozeUntil), dismiss, open: onOpenChat })

  return (
    <article
      ref={ref}
      aria-label={`${bot?.name ?? "A bot"}: ${card.title}`}
      className={cn(
        "group/card relative grid transition-colors",
        active ? "bg-hover" : "hover:bg-hover",
        open ? "gap-3 p-3" : "min-h-16 px-3 py-2",
      )}
    >
      <div className="flex items-center gap-3">
        <button
          {...{ [ROVING_ITEM]: "" }}
          type="button"
          aria-expanded={open}
          aria-label={open ? `Hide ${card.title}` : `Show ${card.title}`}
          className="absolute inset-0 cursor-pointer outline-none focus-visible:focus-ring-inset"
          onClick={() => setOpen((value) => !value)}
        />
        {bot ? <BotAvatar avatar={bot.avatar} size={28} /> : <span className="block size-7" />}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-sm font-medium">{card.title}</span>
          <span className="truncate text-xs text-muted-foreground">
            <span className="text-foreground">{bot?.name ?? "A bot"}</span> · {card.why}
          </span>
        </span>
        <span className="relative flex shrink-0 items-center gap-1">
          <span
            className={cn(
              "flex items-center gap-0.5 transition-opacity",
              active || open
                ? "opacity-100"
                : "opacity-0 group-hover/card:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            <CardTools card={card} now={now} busy={busy} onSnooze={snooze} onDismiss={dismiss} />
          </span>
          <time
            dateTime={new Date(card.createdAt).toISOString()}
            className="w-7 text-right text-2xs text-muted-foreground tabular-nums"
          >
            {ago(card.createdAt, now)}
          </time>
          <ChevronDown
            className={cn(
              "size-3.5 text-muted-foreground transition-transform",
              open ? "rotate-180" : "",
            )}
            aria-hidden="true"
          />
        </span>
      </div>
      {open ? (
        <div className="relative grid animate-in gap-3 pl-10 duration-200 fade-in-0">
          <CardBody card={card} />
          <KeyHints
            active={active}
            hints={[
              ["S", "snooze"],
              ["X", "dismiss"],
              ["O", "chat"],
            ]}
          />
        </div>
      ) : null}
    </article>
  )
}

/** Avatar, bot and time, the title, and the "why now" line; `children` sits top right. */
function CardHeader({
  card,
  bot,
  now,
  active,
  children,
}: {
  card: DeskCard
  bot: Bot | undefined
  now: number
  active: boolean
  children: ReactNode
}) {
  return (
    <header className="flex items-start gap-2.5">
      {bot ? <BotAvatar avatar={bot.avatar} size={32} /> : <span className="block size-8" />}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="grid gap-1">
          <h3 className="text-sm leading-snug font-medium text-balance">{card.title}</h3>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>{bot?.name ?? "A bot"}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={new Date(card.createdAt).toISOString()} className="tabular-nums">
              {ago(card.createdAt, now)}
            </time>
          </p>
        </div>
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <CornerDownRight className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span>{card.why}</span>
        </p>
      </div>
      <span
        className={cn(
          "flex shrink-0 items-center gap-0.5 transition-opacity",
          active
            ? "opacity-100"
            : "opacity-0 group-hover/card:opacity-100 pointer-coarse:opacity-100",
        )}
      >
        {children}
      </span>
    </header>
  )
}

/** What the bot found, with sources retained in an expanded note. */
function CardBody({ card }: { card: DeskCard }) {
  return (
    <>
      <Markdown text={card.found} className="text-md text-foreground" />
      <CardSources sources={card.sources} />
    </>
  )
}

/** Supporting sources stay separate from the task's action, or below a note's finding. */
function CardSources({ sources }: { sources: DeskCard["sources"] }) {
  if (sources.length === 0) return null

  return (
    <ul className="relative flex min-w-0 flex-wrap gap-x-4 gap-y-2" aria-label="Sources">
      {sources.map((source) => (
        <li key={source.url} className="min-w-0">
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-sm text-xs text-muted-foreground underline decoration-foreground/25 underline-offset-4 hover:text-foreground hover:decoration-foreground focus-visible:focus-ring pointer-coarse:min-h-11"
          >
            <SiteFavicon url={source.url} className="size-3.5 shrink-0" />
            <span className="break-words">{source.label}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/** The draft an action will send, as a quoted block; long drafts fold with "Show all". */
function Draft({ action }: { action: DeskAction }) {
  const [expanded, setExpanded] = useState(false)

  const text = action.preview ?? ""
  const long = text.split("\n").length > DRAFT_LINES || text.length > DRAFT_CHARS

  return (
    <figure className="grid gap-1.5 rounded-r-lg border-l-2 border-warning/60 bg-muted/50 py-2.5 pr-3 pl-3.5">
      <figcaption className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        Draft · {action.label}
      </figcaption>
      <div className="relative">
        <pre
          className={cn(
            "font-sans text-sm leading-relaxed whitespace-pre-wrap text-foreground",
            long && !expanded
              ? "max-h-[5.5rem] overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
              : "",
          )}
        >
          {text}
        </pre>
      </div>
      {long ? (
        <button
          type="button"
          className="justify-self-start text-xs text-link hover:underline"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show less" : "Show all"}
        </button>
      ) : null}
    </figure>
  )
}

/** Snooze (presets), dismiss and open the card's chat. */
function CardTools({
  card,
  now,
  busy,
  onSnooze,
  onDismiss,
}: {
  card: DeskCard
  now: number
  busy: boolean
  onSnooze: (until: number) => void
  onDismiss: () => void
}) {
  return (
    <>
      <IconTooltip label="Open chat (O)">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Open chat"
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
      </IconTooltip>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              disabled={busy}
              variant="ghost"
              size="icon-xs"
              aria-label="Snooze"
              title="Snooze (S)"
            />
          }
        >
          <AlarmClock aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {snoozePresets(new Date(now)).map((preset) => (
            <DropdownMenuItem key={preset.id} onSelect={() => onSnooze(preset.until)}>
              {preset.label}
              <DropdownMenuShortcut className="tracking-normal">
                {wakeTime(preset.until)}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <IconTooltip label="Dismiss (X)">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Dismiss"
          disabled={busy}
          onClick={onDismiss}
        >
          <X aria-hidden="true" />
        </Button>
      </IconTooltip>
    </>
  )
}

/** The focused card's keys, shown only while it has focus. */
function KeyHints({ active, hints }: { active: boolean; hints: readonly [string, string][] }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "ml-auto hidden items-center gap-2.5 text-2xs text-muted-foreground transition-opacity sm:flex",
        active ? "opacity-100" : "opacity-0",
      )}
    >
      {hints.map(([key, label]) => (
        <span key={key} className="flex items-center gap-1">
          <Kbd className="h-4 min-w-4 text-2xs">{key}</Kbd>
          {label}
        </span>
      ))}
    </span>
  )
}
