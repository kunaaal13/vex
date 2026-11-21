import { Link, useNavigate } from "@tanstack/react-router"
import { type Bot, BotSection, CreateBotInput } from "@vex/core/bots/schema"
import { botStatus } from "@vex/core/inbox/inbox"
import type { InboxItem } from "@vex/core/inbox/schema"
import { cn } from "cn"
import { type ReactNode, useMemo } from "react"
import { z } from "zod"

import {
  applyRosterPatch,
  botRoster,
  JUMP_KEYS,
  jumpIndex,
  jumpOrder,
  type RosterPatch,
  rosterFace,
  sectionNames,
  StatusDot,
  updateCachedBot,
} from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { useAlert } from "@/shared/ui/alert"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/shared/ui/dropdown-menu"
import {
  Bell,
  BellOff,
  CalendarClock,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FolderInput,
  FolderPlus,
  MessageSquare,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Settings2,
  Trash2,
  Undo2,
} from "@/shared/ui/icons"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"
import { LASTING_TOAST, toast } from "@/shared/ui/toast"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ACTIVE_ROW, MenuRow, RAIL, RailFace } from "./sidebar-rows"

/** A bot row: one line (name only). */
const BOT_ROW = cn("h-10 font-medium text-sidebar-foreground", RAIL)

/** A section or Hidden header: small muted text with a fold chevron; gone in the collapsed rail. */
const FOLD_ROW =
  "h-7 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden [&>svg]:size-3"

const FOLDED_KEY = "vex-roster-folded"
const HIDDEN_OPEN_KEY = "vex-roster-hidden-open"
const EMPTY_INBOX: readonly InboxItem[] = []

/** Mirrors the screen-reader labels in StatusDot, so a row's name carries its status. */
const STATUS_LABEL = {
  waiting: "Waiting on you",
  working: "Working",
  unread: "New reply",
  failed: "Reply failed",
} as const

/** What a bot row's menu can do; the roster owns the writes. */
interface RosterActions {
  sections: readonly string[]
  update: (patch: RosterPatch) => void
  rename: (bot: Bot) => void
  newSection: (bot: Bot) => void
  remove: (bot: Bot) => void
}

/**
 * The sidebar's Bots list: pinned on top, the main list, folding sections, then a folded Hidden
 * row. A bot's ⋯ button or right-click pins, renames, files, mutes or hides it; ⌘1…⌘9 open the
 * first nine.
 */
export function BotRoster({
  bots,
  inbox,
  failed,
  onRetry,
  onDelete,
}: {
  bots: Bot[] | null
  inbox: readonly InboxItem[]
  /** The bot list never loaded: show the failure, not a loading line that never ends. */
  failed: boolean
  onRetry: () => void
  onDelete: (bot: Bot) => void
}) {
  const navigate = useNavigate()
  const { userId, actions } = useHubActions()
  const alert = useAlert()

  const [folded, setFolded] = useStoredState(FOLDED_KEY, z.array(z.string()), [])
  const [hiddenOpen, setHiddenOpen] = useStoredState(HIDDEN_OPEN_KEY, z.boolean(), false)

  const inboxByBot = useMemo(() => {
    const grouped = new Map<number, InboxItem[]>()

    for (const item of inbox) {
      const items = grouped.get(item.botId) ?? []

      items.push(item)
      grouped.set(item.botId, items)
    }

    return grouped
  }, [inbox])
  const roster = botRoster(bots ?? [])
  const foldedSet = new Set(folded)
  const jumps = jumpOrder(roster, foldedSet)

  const update = useActionMutation({
    mutationFn: (patch: RosterPatch) => actions.updateBot(patch),
    optimistic: {
      queryKey: hubQueries.bots(userId).queryKey,
      update: (cached: Bot[] | undefined, patch) =>
        updateCachedBot(cached, patch.botId, (item) => applyRosterPatch(item, patch)),
    },
    errorMessage: "Could not update bot",
  })

  function toggleSection(name: string) {
    setFolded(foldedSet.has(name) ? folded.filter((item) => item !== name) : [...folded, name])
  }

  function jump(index: number) {
    const bot = jumps[index]

    if (!bot) return

    void navigate({ to: "/bots/$botId", params: { botId: bot.id } })
  }

  async function rename(bot: Bot) {
    const answer = await alert.prompt({
      title: `Rename ${bot.name}`,
      label: "Name",
      defaultValue: bot.name,
      confirmLabel: "Rename",
      maxLength: 40,
    })

    if (answer === null || answer === bot.name) return

    const name = CreateBotInput.shape.name.safeParse(answer)

    if (!name.success) {
      toast.error("Keep the name to 40 characters or fewer.", { duration: LASTING_TOAST })

      return
    }

    update.mutate({ botId: bot.id, name: name.data })
  }

  async function newSection(bot: Bot) {
    const answer = await alert.prompt({
      title: "New section",
      description: `${bot.name} moves into it. Sections sort by name.`,
      label: "Section name",
      placeholder: "Work",
      confirmLabel: "Create and move",
      maxLength: 40,
    })

    if (answer === null) return

    const section = BotSection.safeParse(answer)

    if (!section.success) {
      toast.error("Keep the section name to 40 characters or fewer.", {
        duration: LASTING_TOAST,
      })

      return
    }

    update.mutate({ botId: bot.id, section: section.data })
  }

  const rowActions: RosterActions = {
    sections: sectionNames(bots ?? []),
    update: (patch) => update.mutate(patch),
    rename: (bot) => void rename(bot),
    newSection: (bot) => void newSection(bot),
    remove: onDelete,
  }

  const empty = bots !== null && bots.every((bot) => bot.kind === "vector")

  return (
    <SidebarGroup>
      {JUMP_KEYS.map((digit) => (
        <JumpHotkey key={digit} digit={digit} onJump={jump} />
      ))}
      <SidebarGroupLabel>Bots</SidebarGroupLabel>
      {!empty ? (
        <IconTooltip label="New bot">
          <SidebarGroupAction render={<Link to="/bots/new" aria-label="New bot" />}>
            <Plus aria-hidden="true" />
          </SidebarGroupAction>
        </IconTooltip>
      ) : null}
      <SidebarMenu>
        {bots === null && failed ? (
          <ErrorState
            message="Couldn't load your bots."
            onRetry={onRetry}
            className="gap-1.5 px-2 py-1 text-xs group-data-[collapsible=icon]:hidden"
          />
        ) : null}
        {bots === null && !failed ? (
          <LoadingState className="px-2 py-1 group-data-[collapsible=icon]:hidden" />
        ) : null}
        {empty ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="New bot"
              className={cn(
                RAIL,
                "h-10 text-muted-foreground hover:text-foreground group-data-[collapsible=icon]:pl-3! [&>svg]:mx-1.25 [&>svg]:size-4 group-data-[collapsible=icon]:[&>svg]:mx-0 group-data-[collapsible=icon]:[&>svg]:size-5",
              )}
              render={<Link to="/bots/new" />}
            >
              <Plus aria-hidden="true" />
              <span>New bot</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ) : null}
        {[...roster.pinned, ...roster.main].map((bot) => (
          <BotRow
            key={bot.id}
            bot={bot}
            inbox={inboxByBot.get(bot.id) ?? EMPTY_INBOX}
            actions={rowActions}
          />
        ))}
        {roster.sections.map((section) => (
          <FoldGroup
            key={section.name}
            label={section.name}
            count={section.bots.length}
            open={!foldedSet.has(section.name)}
            onToggle={() => toggleSection(section.name)}
          >
            {section.bots.map((bot) => (
              <BotRow
                key={bot.id}
                bot={bot}
                inbox={inboxByBot.get(bot.id) ?? EMPTY_INBOX}
                actions={rowActions}
              />
            ))}
          </FoldGroup>
        ))}
        {roster.hidden.length > 0 ? (
          <FoldGroup
            label="Hidden"
            count={roster.hidden.length}
            open={hiddenOpen}
            onToggle={() => setHiddenOpen(!hiddenOpen)}
          >
            {roster.hidden.map((bot) => (
              <BotRow
                key={bot.id}
                bot={bot}
                inbox={inboxByBot.get(bot.id) ?? EMPTY_INBOX}
                actions={rowActions}
              />
            ))}
          </FoldGroup>
        ) : null}
      </SidebarMenu>
    </SidebarGroup>
  )
}

/** ⌘<digit> opens that place in the jump order; a modifier combo, so it fires while typing too. */
function JumpHotkey({ digit, onJump }: { digit: string; onJump: (index: number) => void }) {
  useHotkey(`mod+${digit}`, () => {
    const index = jumpIndex(digit)

    if (index !== null) onJump(index)
  })

  return null
}

/** A folding header (a section, or Hidden) and, while open, its bots. */
function FoldGroup({
  label,
  count,
  open,
  onToggle,
  children,
}: {
  label: string
  count: number
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton className={FOLD_ROW} aria-expanded={open} onClick={onToggle}>
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "transition-[rotate] duration-(--motion-hover)",
              open ? "rotate-90" : null,
            )}
          />
          <span className="truncate">{label}</span>
          <span className="ml-auto tabular-nums">{count}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open ? children : null}
    </>
  )
}

/** One bot in the roster, with its status dot, pause, mute and pin glyphs, and its menu. */
function BotRow({
  bot,
  inbox,
  actions,
}: {
  bot: Bot
  inbox: readonly InboxItem[]
  actions: RosterActions
}) {
  const status = botStatus(inbox, bot.id)
  const activity = rosterFace(inbox, bot.id, bot.paused)
  const dotStatus = activity === "error" ? "failed" : status
  const label = rowLabel(bot, dotStatus)

  return (
    <MenuRow
      name={bot.name}
      menuClassName="w-52"
      items={<BotMenuItems bot={bot} actions={actions} />}
      row={
        <SidebarMenuButton
          tooltip={bot.name}
          aria-label={label}
          className={BOT_ROW}
          render={<Link to="/bots/$botId" params={{ botId: bot.id }} activeProps={ACTIVE_ROW} />}
        />
      }
    >
      <span className="relative shrink-0">
        <RailFace avatar={bot.avatar} size={26} />
        <StatusDot status={dotStatus} />
      </span>
      <span className="truncate">{bot.name}</span>
      {bot.muted || bot.pinned || bot.paused ? (
        <span
          aria-hidden="true"
          className="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground"
        >
          {bot.paused ? <Pause className="size-3" /> : null}
          {bot.muted ? <BellOff className="size-3" /> : null}
          {bot.pinned ? <Pin className="size-3" /> : null}
        </span>
      ) : null}
    </MenuRow>
  )
}

/**
 * A bot row's accessible name: the name, then its status and the paused, muted and pinned
 * glyphs in words, since the name replaces the row's content for a screen reader.
 */
function rowLabel(bot: Bot, status: keyof typeof STATUS_LABEL | null): string {
  const parts = [bot.name]

  if (status) parts.push(STATUS_LABEL[status])

  if (bot.paused) parts.push("Paused")

  if (bot.muted) parts.push("Notifications muted")

  if (bot.pinned) parts.push("Pinned")

  return parts.join(", ")
}

/** A bot's actions, rendered in both its right-click menu and its ⋯ menu. */
function BotMenuItems({ bot, actions }: { bot: Bot; actions: RosterActions }) {
  const navigate = useNavigate()

  return (
    <>
      <DropdownMenuItem
        onSelect={() => void navigate({ to: "/bots/$botId", params: { botId: bot.id } })}
      >
        <MessageSquare aria-hidden="true" />
        Open chat
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => void navigate({ to: "/bots/$botId/settings", params: { botId: bot.id } })}
      >
        <Settings2 aria-hidden="true" />
        Bot settings
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() =>
          void navigate({ to: "/bots/$botId/settings/engine", params: { botId: bot.id } })
        }
      >
        <Cpu aria-hidden="true" />
        Engine
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() =>
          void navigate({ to: "/bots/$botId/settings/routines", params: { botId: bot.id } })
        }
      >
        <CalendarClock aria-hidden="true" />
        Routines
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => actions.update({ botId: bot.id, pinned: !bot.pinned })}>
        {bot.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
        {bot.pinned ? "Unpin" : "Pin to top"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.rename(bot)}>
        <Pencil aria-hidden="true" />
        Rename…
      </DropdownMenuItem>
      <SectionMenu bot={bot} actions={actions} />
      <DropdownMenuItem onSelect={() => actions.update({ botId: bot.id, muted: !bot.muted })}>
        {bot.muted ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}
        {bot.muted ? "Unmute notifications" : "Mute notifications"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.update({ botId: bot.id, paused: !bot.paused })}>
        {bot.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        {bot.paused ? "Resume bot" : "Pause bot"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.update({ botId: bot.id, hidden: !bot.hidden })}>
        {bot.hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        {bot.hidden ? "Show in list" : "Hide"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => actions.remove(bot)}>
        <Trash2 aria-hidden="true" />
        Delete bot…
      </DropdownMenuItem>
    </>
  )
}

/** "Move to section": the sections in use, back to the main list, or a new one. */
function SectionMenu({ bot, actions }: { bot: Bot; actions: RosterActions }) {
  const others = actions.sections.filter((name) => name !== bot.section)

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <FolderInput aria-hidden="true" />
        Move to section
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-48">
        {others.map((name) => (
          <DropdownMenuItem
            key={name}
            onSelect={() => actions.update({ botId: bot.id, section: name })}
          >
            <span className="truncate">{name}</span>
          </DropdownMenuItem>
        ))}
        {bot.section === null ? null : (
          <DropdownMenuItem onSelect={() => actions.update({ botId: bot.id, section: null })}>
            <Undo2 aria-hidden="true" />
            Back to the main list
          </DropdownMenuItem>
        )}
        {others.length > 0 || bot.section !== null ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => actions.newSection(bot)}>
          <FolderPlus aria-hidden="true" />
          New section…
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
