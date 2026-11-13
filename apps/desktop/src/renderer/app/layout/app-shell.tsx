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
  PanelLeft,
  Plus,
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
import { TAB_PAGES } from "@/shared/lib/screen-transition"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { BrandMark } from "@/shared/ui/brand-mark"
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

import { CommandPalette } from "./command-palette"
import { MobileTabBar } from "./mobile-tab-bar"
import { PlanUsageRings } from "./plan-usage"
import { SettingsNav } from "./settings-nav"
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

/** A bot row: one line (name only), so shorter than a room row. */
const BOT_ROW = cn("h-9", RAIL)

/** Icon rows (Inbox, Settings): larger glyphs in the collapsed rail. */
const ICON_ROW = cn(RAIL, "[&>svg]:size-4 group-data-[collapsible=icon]:[&>svg]:size-5")

/**
 * The sidebar's top: the Kriyabot mark and name, and the collapse button. Collapsed, the mark
 * alone shows and turns into the expand button on hover.
 */
function SidebarBrand() {
  const { state, toggleSidebar } = useSidebar()

  if (state === "collapsed") {
    return (
      <button
        type="button"
        onClick={toggleSidebar}
        aria-label="Expand sidebar"
        title="Expand sidebar"
        data-brand-trigger
        className="group/brand mx-auto grid size-9 cursor-pointer place-items-center rounded-lg transition-colors hover:bg-sidebar-accent"
      >
        <BrandMark size={28} className="group-hover/brand:hidden" />
        <PanelLeft
          className="hidden size-4 text-muted-foreground group-hover/brand:block"
          aria-hidden="true"
        />
      </button>
    )
  }

  return (
    <div className="flex items-center gap-1 px-1">
      <Link
        to="/inbox"
        aria-label="Kriya home"
        data-brand-trigger
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-0.5 py-1"
      >
        <BrandMark size={28} />
        <span className="truncate font-display text-[1.05rem] font-bold tracking-[-0.03em] text-foreground">
          Kriya
        </span>
      </Link>
      <SidebarTrigger className="text-muted-foreground" />
    </div>
  )
}

/** The signed-in app: the sidebar (bots, rooms, inbox) beside the selected screen. */
export function AppShell({ user }: { user: SessionUser }) {
  useAppViewport()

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
                <BotAvatar
                  avatar={karta.avatar}
                  size={18}
                  className="shrink-0 group-data-[collapsible=icon]:size-5"
                />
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
            <p className="px-2 py-1 text-md text-muted-foreground group-data-[collapsible=icon]:hidden">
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
                      size="lg"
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
                    <BotAvatar avatar={bot.avatar} size={26} />
                    <StatusDot status={botStatus(state.inbox, bot.id)} />
                  </span>
                  <span className="truncate text-md text-foreground/95">{bot.name}</span>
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
        <SidebarHeader className="h-(--app-header-height) justify-center py-0">
          <SidebarBrand />
        </SidebarHeader>

        {inSettings ? (
          <SettingsNav
            rowClassName={ICON_ROW}
            admin={user.role === "owner" || user.role === "admin"}
          />
        ) : (
          appNav
        )}

        {/* Plan meters sit at the foot of the navigation, above the account row's divider. */}
        <PlanUsageRings userId={user.id} className="shrink-0 px-2 pb-2" />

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
