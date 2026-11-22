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
  updateCachedBot,
} from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { useAlert } from "@/shared/ui/alert"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import { Delayed } from "@/shared/ui/delayed"
import {
  TriangleAlert,
  Bell,
  BellOff,
  CalendarClock,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FolderInput,
  FolderPlus,
  Loader2,
  MessageSquare,
  MessageSquareText,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Settings2,
  ShieldQuestion,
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
import { toast } from "@/shared/ui/toast"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ACTIVE_ROW, NAV_ROW, RailFace } from "./sidebar-rows"

/** A bot row: one line (name only). */
const BOT_ROW = NAV_ROW

/** A section or Hidden header: small muted text with a fold chevron; gone in the collapsed rail. */
const FOLD_ROW =
  "h-8 gap-2 rounded-md pointer-coarse:min-h-11 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden [&>svg]:mx-0.5 [&>svg]:size-4"

const FOLDED_KEY = "vex-roster-folded"
const HIDDEN_OPEN_KEY = "vex-roster-hidden-open"
const EMPTY_INBOX: readonly InboxItem[] = []

/** The row accessible name and trailing status tooltip share these labels. */
const STATUS_LABEL = {
  waiting: "Waiting on you",
  working: "Working",
  unread: "New reply",
  failed: "Reply failed",
} as const

const STATUS_ICON = {
  waiting: ShieldQuestion,
  working: Loader2,
  unread: MessageSquareText,
  failed: TriangleAlert,
} as const

const STATUS_TONE = {
  waiting: "text-warning",
  working: "text-muted-foreground",
  unread: "text-muted-foreground",
  failed: "text-destructive",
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
 * row. Right-click a bot to pin, rename, file, mute or hide it; ⌘1…⌘9 open the first nine.
 */
export function BotRoster({
  bots,
  inbox,
  onDelete,
}: {
  bots: Bot[] | null
  inbox: readonly InboxItem[]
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
    })

    if (answer === null || answer === bot.name) return

    const name = CreateBotInput.shape.name.safeParse(answer)

    if (!name.success) {
      toast.error("Keep the name to 40 characters or fewer.")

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
    })

    if (answer === null) return

    const section = BotSection.safeParse(answer)

    if (!section.success) {
      toast.error("Keep the section name to 40 characters or fewer.")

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
        {bots === null ? (
          <Delayed>
            <p className="px-2 py-1 text-md text-muted-foreground">Loading…</p>
          </Delayed>
        ) : null}
        {empty ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Create a bot"
              className={cn(
                NAV_ROW,
                "text-muted-foreground hover:text-foreground [&>svg]:mx-0.5 [&>svg]:size-4",
              )}
              render={<Link to="/bots/new" aria-label="Create a bot" />}
            >
              <Plus aria-hidden="true" />
              <span>Create a bot</span>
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
            className={cn("transition-transform", open ? "rotate-90" : null)}
          />
          <span className="truncate">{label}</span>
          <span className="ml-auto tabular-nums">{count}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open ? children : null}
    </>
  )
}

/** One bot in the roster, with its status dot, pause, mute and pin glyphs, and its context menu. */
export function BotRow({
  bot,
  inbox,
  actions,
}: {
  bot: Bot
  inbox: readonly InboxItem[]
  actions: RosterActions
}) {
  const navigate = useNavigate()

  const status = botStatus(inbox, bot.id)
  const activity = rosterFace(inbox, bot.id, bot.paused)
  const dotStatus = activity === "error" ? "failed" : status
  const StatusIcon = dotStatus ? STATUS_ICON[dotStatus] : null
  const label = dotStatus ? `${bot.name}, ${STATUS_LABEL[dotStatus]}` : bot.name

  return (
    <SidebarMenuItem>
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <SidebarMenuButton
              tooltip={bot.name}
              aria-label={label}
              className={BOT_ROW}
              render={
                <Link to="/bots/$botId" params={{ botId: bot.id }} activeProps={ACTIVE_ROW} />
              }
            />
          }
        >
          <RailFace avatar={bot.avatar} size={20} />
          <span className="min-w-0 truncate">{bot.name}</span>
          {dotStatus || bot.muted || bot.pinned || bot.paused ? (
            <span className="ms-auto flex shrink-0 items-center gap-1.5 text-muted-foreground">
              {dotStatus && StatusIcon ? (
                <span title={STATUS_LABEL[dotStatus]} className="inline-flex shrink-0">
                  <StatusIcon
                    aria-hidden="true"
                    className={cn(
                      "size-3.5",
                      STATUS_TONE[dotStatus],
                      dotStatus === "working" && "animate-spin motion-reduce:animate-none",
                    )}
                  />
                </span>
              ) : null}
              {bot.paused ? <Pause className="size-3" aria-label="Paused" /> : null}
              {bot.muted ? <BellOff className="size-3" aria-label="Notifications muted" /> : null}
              {bot.pinned ? <Pin className="size-3" aria-label="Pinned" /> : null}
            </span>
          ) : null}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem
            onSelect={() => void navigate({ to: "/bots/$botId", params: { botId: bot.id } })}
          >
            <MessageSquare aria-hidden="true" />
            Open chat
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() =>
              void navigate({ to: "/bots/$botId/settings", params: { botId: bot.id } })
            }
          >
            <Settings2 aria-hidden="true" />
            Bot settings
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() =>
              void navigate({ to: "/bots/$botId/settings/engine", params: { botId: bot.id } })
            }
          >
            <Cpu aria-hidden="true" />
            Engine and model
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() =>
              void navigate({ to: "/bots/$botId/settings/routines", params: { botId: bot.id } })
            }
          >
            <CalendarClock aria-hidden="true" />
            Routines
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => actions.update({ botId: bot.id, pinned: !bot.pinned })}>
            {bot.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
            {bot.pinned ? "Unpin" : "Pin to top"}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.rename(bot)}>
            <Pencil aria-hidden="true" />
            Rename…
          </ContextMenuItem>
          <SectionMenu bot={bot} actions={actions} />
          <ContextMenuItem onSelect={() => actions.update({ botId: bot.id, muted: !bot.muted })}>
            {bot.muted ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}
            {bot.muted ? "Unmute notifications" : "Mute notifications"}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.update({ botId: bot.id, paused: !bot.paused })}>
            {bot.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            {bot.paused ? "Resume bot" : "Pause bot"}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.update({ botId: bot.id, hidden: !bot.hidden })}>
            {bot.hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            {bot.hidden ? "Show in list" : "Hide"}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={() => actions.remove(bot)}>
            <Trash2 aria-hidden="true" />
            Delete bot…
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </SidebarMenuItem>
  )
}

/** "Move to section": the sections in use, back to the main list, or a new one. */
function SectionMenu({ bot, actions }: { bot: Bot; actions: RosterActions }) {
  const others = actions.sections.filter((name) => name !== bot.section)

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <FolderInput aria-hidden="true" />
        Move to section
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-48">
        {others.map((name) => (
          <ContextMenuItem
            key={name}
            onSelect={() => actions.update({ botId: bot.id, section: name })}
          >
            <span className="truncate">{name}</span>
          </ContextMenuItem>
        ))}
        {bot.section === null ? null : (
          <ContextMenuItem onSelect={() => actions.update({ botId: bot.id, section: null })}>
            <Undo2 aria-hidden="true" />
            Back to the main list
          </ContextMenuItem>
        )}
        {others.length > 0 || bot.section !== null ? <ContextMenuSeparator /> : null}
        <ContextMenuItem onSelect={() => actions.newSection(bot)}>
          <FolderPlus aria-hidden="true" />
          New section…
        </ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
