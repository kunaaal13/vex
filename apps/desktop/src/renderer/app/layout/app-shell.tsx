import { useQuery } from "@tanstack/react-query"
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router"
import { cardNeedsUser } from "@vex/chat/desk"
import { needsYouCount } from "@vex/chat/inbox"
import type { Bot } from "@vex/protocol/hub-socket"
import type { Room } from "@vex/protocol/rooms"
import { errorMessage } from "@vex/shared/errors"
import { cn } from "cn"
import { type CSSProperties, useState } from "react"
import { z } from "zod"

import { ShortcutsSheet } from "@/features/shortcuts-sheet"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import type { SessionUser } from "@/shared/auth/session"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppBadge } from "@/shared/hooks/use-app-badge"
import { useAppViewport } from "@/shared/hooks/use-app-viewport"
import { useNow } from "@/shared/hooks/use-now"
import { useOnChange } from "@/shared/hooks/use-on-change"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { TAB_PAGES } from "@/shared/lib/screen-transition"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import {
  CalendarClock,
  House,
  Inbox,
  Plus,
  Search,
  Settings,
  Trash2,
  UsersRound,
} from "@/shared/ui/icons"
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
  SidebarTrigger,
  useSidebar,
} from "@/shared/ui/sidebar"
import { IconTooltip, Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

import { BotRoster } from "./bot-roster"
import { BotSettingsNav } from "./bot-settings-nav"
import { CommandPalette } from "./command-palette"
import { MobileTabBar } from "./mobile-tab-bar"
import { PlanUsageRings } from "./plan-usage"
import { ProjectNav } from "./project-nav"
import { SettingsNav } from "./settings-nav"
import { ACTIVE_ROW, NewRow, RAIL, RailFace } from "./sidebar-rows"
import { UpdateReady } from "./update-ready"
import { UserMenu } from "./user-menu"

/** The collapsed rail is wider than shadcn's 3rem, so bot faces and icons read at a glance. */
const SIDEBAR_SIZES: CSSProperties & Record<`--${string}`, string> = {
  "--sidebar-width": "16rem",
  "--sidebar-width-icon": "3.75rem",
}

/** Bot, room and account rows: a 32px face beside two lines of text. */
const ROW = cn("h-11", RAIL)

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

/** The dot-grid Vex mark, kept flat like the rest of the navigation chrome. */
function VexMark() {
  return (
    <svg viewBox="0 0 500 500" fill="currentColor" className="size-4 shrink-0" aria-hidden="true">
      {[0, 104.17, 208.33, 312.5, 416.67].map((y) => (
        <g key={y}>
          <rect x="0" y={y} width="83.33" height="83.33" rx="17.36" />
          <rect x="416.67" y={y} width="83.33" height="83.33" rx="17.36" />
        </g>
      ))}
      {[104.17, 312.5].map((x) => (
        <g key={x}>
          <rect x={x} y="0" width="83.33" height="83.33" rx="17.36" />
          <rect x={x} y="416.67" width="83.33" height="83.33" rx="17.36" />
        </g>
      ))}
      <circle cx="250" cy="250" r="41.67" />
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
              "grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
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
    <div className="flex min-w-0 items-center gap-0.5 px-1">
      <Link
        to="/"
        aria-label="Vex home"
        className="mr-auto flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <VexMark />
        <span className="text-md font-medium tracking-tight">vex</span>
      </Link>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={onSearch}
              aria-label="Search"
              className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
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

  // Only a list that never loaded is worth a banner: a failed refetch keeps the last good data,
  // and the live socket brings the next change anyway.
  const failed = [botList, roomList, inbox].find((list) => list.error && list.data === undefined)
  const failure = failed?.error ?? null

  const state = {
    bots: botList.data ?? null,
    rooms: roomList.data ?? null,
    inbox: inbox.data ?? [],
    error: failure ? errorMessage(failure, "Could not load navigation.") : null,
  }

  const inSettings = useLocation({
    select: (location) => location.pathname.startsWith("/settings"),
  })

  // Where "Back to app" returns: the last page outside settings, or Home before there is one.
  const appHref = useLocation({
    select: (location) => (location.pathname.startsWith("/settings") ? null : location.href),
  })
  const [backHref, setBackHref] = useState(() => appHref ?? "/")

  useOnChange(appHref, (next) => {
    if (next !== null) setBackHref(next)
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

  // Vector has its own row; the Bots list (`BotRoster`) is everything else.
  const vector = state.bots?.find((bot) => bot.kind === "vector") ?? null

  const appNav = (
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Home"
              className={ICON_ROW}
              render={<Link to="/" activeProps={ACTIVE_ROW} activeOptions={{ exact: true }} />}
            >
              <House aria-hidden="true" />
              <span>Home</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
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
          {vector ? (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Vector: set up anything"
                className={ICON_ROW}
                render={
                  <Link to="/bots/$botId" params={{ botId: vector.id }} activeProps={ACTIVE_ROW} />
                }
              >
                <RailFace avatar={vector.avatar} size={16} />
                <span>Vector</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
      </SidebarGroup>

      <BotRoster bots={state.bots} inbox={state.inbox} onDelete={(bot) => void onDeleteBot(bot)} />

      <ProjectNav userId={user.id} />

      <SidebarGroup>
        <SidebarGroupLabel>Rooms</SidebarGroupLabel>
        {state.rooms?.length ? (
          <IconTooltip label="New room">
            <SidebarGroupAction render={<Link to="/rooms/new" aria-label="New room" />}>
              <Plus aria-hidden="true" />
            </SidebarGroupAction>
          </IconTooltip>
        ) : null}
        <SidebarMenu>
          {state.rooms?.length === 0 ? <NewRow to="/rooms/new" label="New room" /> : null}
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
            backHref={backHref}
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
      </Sidebar>

      <SidebarInset className="min-h-0 overflow-hidden bg-app-content">
        {ownBar ? null : (
          <div className="flex h-11 items-center border-b border-app-surface-divider px-2 md:hidden">
            <SidebarTrigger />
          </div>
        )}
        {state.error ? (
          <div
            role="alert"
            className="flex items-center gap-3 border-b border-app-surface-divider bg-secondary px-4 py-1.5 text-xs text-muted-foreground"
          >
            <p className="min-w-0 flex-1 truncate" title={state.error}>
              Could not load your bots, rooms or inbox.
            </p>
            <Button size="xs" variant="ghost" onClick={() => void failed?.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
        <MobileTabBar needsYou={needsYou} />
      </SidebarInset>
      <TitleBarToggle />
      <CommandPalette userId={user.id} open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutsSheet />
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

const SIDEBAR_KEY = "vex-sidebar-collapsed"

/**
 * Whether the sidebar was left collapsed. Saved as JSON `true`/`false`; older builds wrote "1"/"0",
 * which parse as numbers and still read back the same way.
 */
const SidebarCollapsed = z.union([z.boolean(), z.literal([0, 1]).transform((flag) => flag === 1)])
