import { cardNeedsUser } from "@kriyabot/chat/desk"
import { type BotStatus, botStatus, needsYouCount } from "@kriyabot/chat/inbox"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Room } from "@kriyabot/protocol/rooms"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import {
  CalendarClock,
  Cpu,
  Inbox,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Settings2,
  Trash2,
  UsersRound,
} from "lucide-react"
import { type CSSProperties, useState } from "react"
import { z } from "zod"

import { AskKartaLink } from "@/features/ask-karta"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import type { SessionUser } from "@/shared/auth/session"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppBadge } from "@/shared/hooks/use-app-badge"
import { useAppViewport } from "@/shared/hooks/use-app-viewport"
import { useNow } from "@/shared/hooks/use-now"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { useWindowGlass } from "@/shared/hooks/use-window-glass"
import { TAB_PAGES } from "@/shared/lib/screen-transition"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import { Delayed } from "@/shared/ui/delayed"
import { RoomAvatar } from "@/shared/ui/room-avatar"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/shared/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

import { BotSettingsNav } from "./bot-settings-nav"
import { CommandPalette } from "./command-palette"
import { MobileTabBar } from "./mobile-tab-bar"
import { PlanUsageRings } from "./plan-usage"
import { SettingsNav } from "./settings-nav"
import { UpdateReady } from "./update-ready"
import { UserMenu } from "./user-menu"

/** The collapsed rail is wider than shadcn's 3rem, so bot faces and icons read at a glance. */
const SIDEBAR_SIZES: CSSProperties & Record<`--${string}`, string> = {
  "--sidebar-width": "16rem",
  "--sidebar-width-icon": "3.75rem",
}

/** In the collapsed rail a row keeps only its first child (face, tile or icon), centred. */
const RAIL =
  "group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&>:not(:first-child)]:hidden"

/** Bot, room and account rows: a 32px face beside two lines of text. */
const ROW = cn("h-11", RAIL)

/** A bot row: one line (name only), as tall as the rows above it. */
const BOT_ROW = cn("h-8", RAIL)

/** Icon rows (Inbox, Settings): larger glyphs in the collapsed rail. */
const ICON_ROW = cn(RAIL, "[&>svg]:size-4 group-data-[collapsible=icon]:[&>svg]:size-5")

/** The sidebar glyph: a rounded frame with its left panel filled. */
function SidebarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect
        x="1.75"
        y="2.75"
        width="12.5"
        height="10.5"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M4.5 2.75h2v10.5h-2a2.75 2.75 0 0 1-2.75-2.75v-5A2.75 2.75 0 0 1 4.5 2.75Z"
        fill="currentColor"
      />
    </svg>
  )
}

/** The small sidebar button: the same size and glyph wherever it sits. */
function SidebarToggle({ className }: { className?: string }) {
  const { state, toggleSidebar } = useSidebar()
  const label = state === "collapsed" ? "Expand sidebar" : "Collapse sidebar"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={label}
            className={cn(
              "grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
              className,
            )}
          />
        }
      >
        <SidebarGlyph className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label} ⌘B</TooltipContent>
    </Tooltip>
  )
}

/**
 * The sidebar's top row: search and, off macOS, the sidebar button. On macOS the button sits in
 * the title bar beside the traffic lights instead (`TitleBarToggle`), so it never moves.
 */
function SidebarTopBar({ onSearch }: { onSearch: () => void }) {
  const { state } = useSidebar()

  if (state === "collapsed")
    return <SidebarToggle className="mx-auto in-data-[desktop=darwin]:hidden" />

  return (
    <div className="flex items-center justify-end gap-0.5 px-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={onSearch}
              aria-label="Search"
              className="grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
            />
          }
        >
          <Search className="size-4" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent side="bottom">Search ⌘K</TooltipContent>
      </Tooltip>
      <SidebarToggle className="in-data-[desktop=darwin]:hidden" />
    </div>
  )
}

/** A bot face in a sidebar row: row-sized when open, larger in the collapsed rail. */
function RailFace({ avatar, size }: { avatar: Bot["avatar"]; size: number }) {
  const { state } = useSidebar()

  return <BotAvatar avatar={avatar} size={state === "collapsed" ? 28 : size} className="shrink-0" />
}

/** macOS: the sidebar button in the title bar, right of the traffic lights, open or collapsed. */
function TitleBarToggle() {
  return (
    <div className="fixed top-2.5 left-[calc(var(--desktop-traffic-lights-width)+12px)] z-30 hidden [-webkit-app-region:no-drag] in-data-[desktop=darwin]:md:block">
      <SidebarToggle />
    </div>
  )
}

/** The signed-in app: the sidebar (bots, rooms, inbox) beside the selected screen. */
export function AppShell({ user }: { user: SessionUser }) {
  useAppViewport()
  // The saved window glass (macOS), applied once the app opens.
  useWindowGlass()

  const navigate = useNavigate()
  const { actions, forgetBot } = useHubActions()
  const alert = useAlert()
  const botList = useQuery(hubQueries.bots(user.id))
  const roomList = useQuery(hubQueries.rooms(user.id))
  const inbox = useQuery(hubQueries.inbox(user.id))
  const desk = useQuery(hubQueries.desk(user.id))

  const deleteBot = useActionMutation({
    mutationFn: actions.deleteBot,
    // Leave the bot's pages before its caches go, so they never render "not found".
    onSuccess: async (_, botId) => {
      await navigate({ to: "/" })
      void forgetBot(botId)
    },
    loadingMessage: "Deleting bot…",
    successMessage: "Bot deleted",
    errorMessage: "Could not delete bot",
  })

  const deleteRoom = useActionMutation({
    mutationFn: actions.deleteRoom,
    onSuccess: () => navigate({ to: "/inbox" }),
    loadingMessage: "Deleting room…",
    successMessage: "Room deleted",
    errorMessage: "Could not delete room",
  })

  const failure = botList.error ?? roomList.error ?? inbox.error

  const state = {
    bots: botList.data ?? null,
    rooms: roomList.data ?? null,
    inbox: inbox.data ?? [],
    error: failure ? errorMessage(failure, "Could not load navigation.") : null,
  }

  const inSettings = useLocation({
    select: (location) => location.pathname.startsWith("/settings"),
  })

  // A bot's settings swap the sidebar for that bot's sections.
  const settingsBotId = useLocation({
    select: (location) => /^\/bots\/([^/]+)\/settings/.exec(location.pathname)?.[1] ?? null,
  })
  const settingsBot =
    settingsBotId === null
      ? null
      : (state.bots?.find((bot) => String(bot.id) === settingsBotId) ?? null)

  // Phones: a chat or a room has the sidebar button in its own header, and top-level pages have
  // the tab bar, so neither needs the shell's top bar.
  const ownBar = useLocation({ select: (location) => hasOwnPhoneBar(location.pathname) })

  const [paletteOpen, setPaletteOpen] = useState(false)

  const now = useNow(60_000)
  const asks = (desk.data ?? []).filter((card) => cardNeedsUser(card, now)).length
  const needsYou = needsYouCount(state.inbox) + asks

  useAppBadge(needsYou)

  const [collapsed, setCollapsed] = useStoredState(SIDEBAR_KEY, SidebarCollapsed, false)

  async function onDeleteBot(bot: Bot) {
    const remove = await alert.confirm({
      title: `Delete ${bot.name}?`,
      description: "Its whole conversation and memory go too. This cannot be undone.",
      destructive: true,
      confirmLabel: "Delete bot",
    })

    if (!remove) return

    deleteBot.mutate(bot.id)
  }

  async function onDeleteRoom(room: Room) {
    const remove = await alert.confirm({
      title: `Delete ${room.name}?`,
      description: "Its messages go too; the bots keep their own chats.",
      destructive: true,
      confirmLabel: "Delete room",
    })

    if (!remove) return

    deleteRoom.mutate(room.id)
  }

  // Karta has its own row; the Bots list is everything else.
  const karta = state.bots?.find((bot) => bot.kind === "karta") ?? null
  const bots = state.bots?.filter((bot) => bot.kind === "bot") ?? null

  const appNav = (
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Inbox"
              className={ICON_ROW}
              render={<Link to="/inbox" activeProps={ACTIVE_ROW} />}
            >
              <Inbox aria-hidden="true" />
              <span>Inbox</span>
            </SidebarMenuButton>
            {needsYou > 0 ? (
              <SidebarMenuBadge
                className="bg-warning/16 text-warning"
                aria-label={`${needsYou} need you`}
              >
                {needsYou}
              </SidebarMenuBadge>
            ) : null}
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Routines"
              className={ICON_ROW}
              render={<Link to="/routines" activeProps={ACTIVE_ROW} />}
            >
              <CalendarClock aria-hidden="true" />
              <span>Routines</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {karta ? (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Karta: set up anything"
                className={ICON_ROW}
                render={
                  <Link to="/bots/$botId" params={{ botId: karta.id }} activeProps={ACTIVE_ROW} />
                }
              >
                <RailFace avatar={karta.avatar} size={16} />
                <span>Karta</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>Bots</SidebarGroupLabel>
        <SidebarGroupAction
          title="New bot"
          render={<Link to="/bots/gallery" aria-label="New bot" />}
        >
          <Plus aria-hidden="true" />
        </SidebarGroupAction>
        <SidebarMenu>
          {state.bots === null ? (
            <Delayed>
              <p className="px-2 py-1 text-md text-muted-foreground">Loading…</p>
            </Delayed>
          ) : null}
          {bots?.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              No bots yet.{" "}
              <AskKartaLink prompt="" className="text-foreground underline underline-offset-4">
                Ask Karta
              </AskKartaLink>
              , or pick one with +.
            </p>
          ) : null}
          {bots?.map((bot) => (
            <SidebarMenuItem key={bot.id}>
              <ContextMenu>
                <ContextMenuTrigger
                  render={
                    <SidebarMenuButton
                      tooltip={bot.name}
                      className={BOT_ROW}
                      render={
                        <Link
                          to="/bots/$botId"
                          params={{ botId: bot.id }}
                          activeProps={ACTIVE_ROW}
                        />
                      }
                    />
                  }
                >
                  <span className="relative shrink-0">
                    <RailFace avatar={bot.avatar} size={18} />
                    <StatusDot status={botStatus(state.inbox, bot.id)} />
                  </span>
                  <span className="truncate">{bot.name}</span>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-44">
                  <ContextMenuItem
                    onSelect={() =>
                      void navigate({ to: "/bots/$botId", params: { botId: bot.id } })
                    }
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
                      void navigate({
                        to: "/bots/$botId/settings/engine",
                        params: { botId: bot.id },
                      })
                    }
                  >
                    <Cpu aria-hidden="true" />
                    Engine and model
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() =>
                      void navigate({
                        to: "/bots/$botId/settings/routines",
                        params: { botId: bot.id },
                      })
                    }
                  >
                    <CalendarClock aria-hidden="true" />
                    Routines
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem variant="destructive" onSelect={() => void onDeleteBot(bot)}>
                    <Trash2 aria-hidden="true" />
                    Delete bot…
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>

      <SidebarGroup>
        <SidebarGroupLabel>Rooms</SidebarGroupLabel>
        <SidebarGroupAction
          title="New room"
          render={<Link to="/rooms/new" aria-label="New room" />}
        >
          <Plus aria-hidden="true" />
        </SidebarGroupAction>
        <SidebarMenu>
          {state.rooms?.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              No rooms yet. Start one with + to put bots in one chat.
            </p>
          ) : null}
          {state.rooms?.map((room) => (
            <SidebarMenuItem key={room.id}>
              <ContextMenu>
                <ContextMenuTrigger
                  render={
                    <SidebarMenuButton
                      size="lg"
                      tooltip={room.name}
                      className={ROW}
                      render={
                        <Link
                          to="/rooms/$roomId"
                          params={{ roomId: room.id }}
                          activeProps={ACTIVE_ROW}
                        />
                      }
                    />
                  }
                >
                  <RoomAvatar
                    avatars={room.botIds.flatMap(
                      (id) => state.bots?.find((bot) => bot.id === id)?.avatar ?? [],
                    )}
                  />
                  <span className="grid min-w-0">
                    <span className="truncate text-md text-foreground/95">{room.name}</span>
                    <span className="truncate text-2xs text-muted-foreground">
                      {room.botIds
                        .flatMap((id) => state.bots?.find((bot) => bot.id === id)?.name ?? [])
                        .join(", ")}
                    </span>
                  </span>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-44">
                  <ContextMenuItem
                    onSelect={() =>
                      void navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })
                    }
                  >
                    <UsersRound aria-hidden="true" />
                    Open room
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem variant="destructive" onSelect={() => void onDeleteRoom(room)}>
                    <Trash2 aria-hidden="true" />
                    Delete room…
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
  )

  return (
    <SidebarProvider
      open={!collapsed}
      onOpenChange={(open) => setCollapsed(!open)}
      style={SIDEBAR_SIZES}
      className="h-(--app-height,100svh) min-h-0 bg-app-shell pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
    >
      <Sidebar collapsible="icon" variant="inset">
        <SidebarHeader className="h-(--app-header-height) justify-center py-0 in-data-[desktop=darwin]:-mt-2">
          <SidebarTopBar onSearch={() => setPaletteOpen(true)} />
        </SidebarHeader>

        {inSettings ? (
          <SettingsNav
            rowClassName={ICON_ROW}
            admin={user.role === "owner" || user.role === "admin"}
          />
        ) : settingsBot ? (
          <BotSettingsNav bot={settingsBot} rowClassName={ICON_ROW} />
        ) : (
          appNav
        )}

        {/* Plan meters sit at the foot of the navigation, above the account row's divider. */}
        <PlanUsageRings userId={user.id} className="shrink-0 px-2 pb-2" />
        <UpdateReady className="shrink-0 px-2 pb-2" />

        <SidebarFooter className="border-t border-sidebar-border/60">
          <SidebarMenu className="flex-row items-center gap-1 group-data-[collapsible=icon]:flex-col">
            <UserMenu user={user} className={ICON_ROW} />
            {inSettings ? null : (
              <SidebarMenuItem className="shrink-0 group-data-[collapsible=icon]:hidden">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Link
                        to="/settings"
                        aria-label="Settings"
                        className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                        activeProps={{ className: "bg-sidebar-selected text-foreground" }}
                      />
                    }
                  >
                    <Settings className="size-4" aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent side="top">Settings</TooltipContent>
                </Tooltip>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="min-h-0 overflow-hidden bg-app-content">
        {ownBar ? null : (
          <div className="flex h-11 items-center border-b border-app-surface-divider px-2 md:hidden">
            <SidebarTrigger />
          </div>
        )}
        {state.error ? (
          <p className="border-b border-app-surface-divider bg-secondary px-4 py-2 text-xs break-all text-muted-foreground">
            {state.error}
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
        <MobileTabBar needsYou={needsYou} />
      </SidebarInset>
      <TitleBarToggle />
      <CommandPalette userId={user.id} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </SidebarProvider>
  )
}

/** Pages that need no shell top bar on phones: tab pages, a bot's chat and a room. */
function hasOwnPhoneBar(pathname: string): boolean {
  if (TAB_PAGES.has(pathname)) return true

  return (
    /^\/bots\/[^/]+$/.test(pathname) ||
    (/^\/rooms\/[^/]+$/.test(pathname) && pathname !== "/rooms/new")
  )
}

const ACTIVE_ROW = {
  "data-active": true,
  className: "bg-sidebar-selected font-medium text-foreground hover:bg-sidebar-selected",
}

const SIDEBAR_KEY = "kriyabot-sidebar-collapsed"

/**
 * Whether the sidebar was left collapsed. Saved as JSON `true`/`false`; older builds wrote "1"/"0",
 * which parse as numbers and still read back the same way.
 */
const SidebarCollapsed = z.union([z.boolean(), z.literal([0, 1]).transform((flag) => flag === 1)])

const STATUS: Record<Exclude<BotStatus, null>, { label: string; dot: string }> = {
  waiting: { label: "Waiting on you", dot: "bg-warning" },
  working: { label: "Working", dot: "bg-success animate-pulse" },
  unread: { label: "New reply", dot: "bg-info" },
}

/** A bot's state on its sidebar avatar: waiting on you, working, or a new reply. */
function StatusDot({ status }: { status: BotStatus }) {
  if (status === null) return null

  return (
    <span
      title={STATUS[status].label}
      className={cn(
        "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-sidebar",
        STATUS[status].dot,
      )}
    >
      <span className="sr-only">{STATUS[status].label}</span>
    </span>
  )
}
