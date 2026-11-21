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
import { IconButton } from "@/shared/ui/icon-button"
import { AlarmClock, ChevronDown, CornerDownRight, MessageSquareText, X } from "@/shared/ui/icons"
import { Kbd } from "@/shared/ui/kbd"
import { SiteFavicon } from "@/shared/ui/link-chip"
import { Markdown } from "@/shared/ui/markdown"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ago } from "../../model/ago"
import { wakeTime } from "../../model/inbox-actions"
import type { useDeskActions } from "../../model/use-desk-actions"

type DeskActions = ReturnType<typeof useDeskActions>

/** The entrance a card plays when it arrives while the inbox is open; still on every visit. */
const ENTRANCE = "animate-in duration-200 ease-out fade-in-0 slide-in-from-top-1"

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
  arrived = false,
  onOpenChat,
}: {
  card: DeskCard
  bot: Bot | undefined
  now: number
  desk: DeskActions
  /** True when the card landed while the inbox was open, so it plays its entrance. */
  arrived?: boolean
  onOpenChat: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  const active = useFocusWithin(ref)

  const [primary, ...others] = card.actions
  const decision = Boolean(primary?.decision)
  const drafts = card.actions.filter((action) => action.preview)
  const busy = desk.act.isPending || desk.update.isPending
  const snoozeUntil = snoozePresets(new Date(now))[0]?.until ?? now + 3 * 60 * 60_000

  const run = (action: DeskAction) => desk.act.mutate({ card, action })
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
      className={cn(
        "group/card relative grid gap-3 rounded-lg border bg-card p-4 transition-[border-color]",
        arrived ? ENTRANCE : null,
        active ? "border-warning" : "border-warning-edge hover:border-warning",
      )}
    >
      <CardHeader card={card} bot={bot} now={now} active={active}>
        <CardTools card={card} now={now} busy={busy} onSnooze={snooze} onDismiss={dismiss} />
      </CardHeader>
      <CardBody card={card} />
      {drafts.map((action) => (
        <Draft key={action.id} action={action} />
      ))}
      <footer className="flex flex-wrap items-center gap-2">
        {decision ? (
          <ul className="grid w-full gap-2" aria-label="Choices">
            {card.actions.map((action) => (
              <li key={action.id} className="min-w-0">
                <DecisionChoice action={action} busy={busy} onChoose={run} />
              </li>
            ))}
          </ul>
        ) : (
          <>
            {primary ? (
              <Button
                {...{ [ROVING_ITEM]: "" }}
                size="sm"
                disabled={busy}
                onClick={() => run(primary)}
              >
                {primary.label}
                <Kbd className="ml-0.5 h-4 min-w-4 bg-primary-foreground/15 text-2xs text-primary-foreground">
                  A
                </Kbd>
              </Button>
            ) : null}
            {others.map((action) => (
              <Button
                key={action.id}
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => run(action)}
              >
                {action.label}
              </Button>
            ))}
          </>
        )}
        <KeyHints
          active={active}
          hints={[
            ["S", "snooze"],
            ["X", "dismiss"],
            ["O", "chat"],
          ]}
        />
      </footer>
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
      className="h-auto min-h-11 w-full flex-col items-start justify-start gap-1 rounded-xl px-3 py-2.5 text-left wrap-anywhere whitespace-normal"
    >
      <span id={`${id}-label`} className="text-sm font-medium">
        {action.label}
      </span>
      <span id={`${id}-impact`} className="text-sm leading-snug text-muted-foreground">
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
  arrived = false,
  onOpenChat,
}: {
  card: DeskCard
  bot: Bot | undefined
  now: number
  desk: DeskActions
  /** True when the card landed while the inbox was open, so it plays its entrance. */
  arrived?: boolean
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
        "group/card relative grid rounded-lg transition-colors",
        arrived ? ENTRANCE : null,
        active ? "bg-hover" : "hover:bg-hover",
        open ? "gap-3 p-3" : "px-2 py-2",
      )}
    >
      <div className="flex items-center gap-3">
        <button
          {...{ [ROVING_ITEM]: "" }}
          type="button"
          aria-expanded={open}
          aria-label={open ? `Hide ${card.title}` : `Show ${card.title}`}
          className="absolute inset-0 cursor-pointer rounded-lg outline-none focus-visible:focus-ring-inset"
          onClick={() => setOpen((value) => !value)}
        />
        {bot ? <BotAvatar avatar={bot.avatar} size={28} /> : <span className="block size-7" />}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-md font-medium" title={card.title}>
            {card.title}
          </span>
          <span className="truncate text-xs text-muted-foreground" title={card.why}>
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
              "size-3.5 text-muted-foreground transition-[rotate]",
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
    <header className="flex items-start gap-3">
      {bot ? <BotAvatar avatar={bot.avatar} size={32} /> : <span className="block size-8" />}
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{bot?.name ?? "A bot"}</span>
          <span aria-hidden="true">·</span>
          <time dateTime={new Date(card.createdAt).toISOString()} className="tabular-nums">
            {ago(card.createdAt, now)}
          </time>
        </p>
        <h3 className="text-sm leading-snug font-medium text-balance">{card.title}</h3>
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

/** What the bot found, then its sources as site chips. */
function CardBody({ card }: { card: DeskCard }) {
  return (
    <>
      <Markdown text={card.found} className="text-sm text-foreground" />
      {card.sources.length > 0 ? (
        <ul className="relative flex flex-wrap gap-1.5" aria-label="Sources">
          {card.sources.map((source) => (
            <li key={source.url}>
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-2.5 pl-1.5 text-xs transition-colors hover:bg-hover focus-visible:focus-ring"
              >
                <SiteFavicon url={source.url} className="size-3.5" />
                {source.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}

/** The draft an action will send, as a quoted block; long drafts fold with "Show all". */
function Draft({ action }: { action: DeskAction }) {
  const [expanded, setExpanded] = useState(false)

  const text = action.preview ?? ""
  const long = text.split("\n").length > DRAFT_LINES || text.length > DRAFT_CHARS

  return (
    <figure className="grid gap-1.5 rounded-r-lg border-l-2 border-warning-edge bg-muted py-2.5 pr-3 pl-3.5">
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
          aria-expanded={expanded}
          className="justify-self-start rounded-xs text-xs text-link hover:underline focus-visible:focus-ring"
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
      <IconButton
        label="Open chat"
        description="Shortcut: O"
        size="xs"
        render={
          <Link
            to="/bots/$botId"
            params={{ botId: card.botId }}
            search={{ thread: card.threadId }}
          />
        }
      >
        <MessageSquareText />
      </IconButton>
      <DropdownMenu>
        <IconTooltip label="Snooze" description="Shortcut: S">
          <DropdownMenuTrigger
            render={
              <Button disabled={busy} variant="ghost" size="icon-xs" className="rounded-md" />
            }
          >
            <AlarmClock aria-hidden="true" />
          </DropdownMenuTrigger>
        </IconTooltip>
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
      <IconButton
        label="Dismiss"
        description="Shortcut: X"
        size="xs"
        disabled={busy}
        onClick={onDismiss}
      >
        <X />
      </IconButton>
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
