import { useQuery } from "@tanstack/react-query"
import { useNavigate, useParams, useRouteContext } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { useRef, useState } from "react"

import { isMacKeyboard } from "@/features/shortcuts-sheet"
import { useBotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { useTheme } from "@/shared/hooks/use-theme"
import { SETTINGS_SECTIONS } from "@/shared/lib/settings-sections"
import { keyLabels } from "@/shared/lib/shortcuts"
import { THEME_NAMES, THEMES } from "@/shared/lib/theme"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/shared/ui/command"
import {
  CalendarClock,
  House,
  Inbox,
  Keyboard,
  LayoutGrid,
  MessageSquare,
  MessageSquarePlus,
  Palette,
  PanelLeft,
  Plus,
  RotateCcw,
  Settings2,
  UsersRound,
} from "@/shared/ui/icons"
import { useSidebar } from "@/shared/ui/sidebar"

/**
 * ⌘K / Ctrl+K: jump anywhere (inbox, bots, rooms, the current bot's chats, settings) or start
 * something new. `open` and `onOpenChange` let the sidebar button open it too.
 */
export function CommandPaletteDialog({
  userId,
  open,
  onOpenChange,
  onShowShortcuts,
}: {
  userId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Opens the keyboard cheat sheet. */
  onShowShortcuts: () => void
}) {
  // The items stay mounted through the close, so the panel fades out whole instead of collapsing
  // to a bare input; they unmount once it is gone, so the next open starts fresh.
  const [present, setPresent] = useState(open)

  if (open && !present) setPresent(true)

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(next) => {
        if (!next) setPresent(false)
      }}
      title="Go to"
      description="Jump to a bot, room, chat or setting, or start something new."
    >
      {present ? (
        <PaletteItems
          userId={userId}
          onDone={() => onOpenChange(false)}
          onShowShortcuts={onShowShortcuts}
        />
      ) : null}
    </CommandDialog>
  )
}

/** A shortcut as the reader's keyboard writes it: "⌘B" on a Mac, "Ctrl+B" elsewhere. */
function shortcutText(combo: string, mac: boolean): string {
  return keyLabels(combo, mac).join(mac ? "" : "+")
}

/** The palette's contents, mounted from open until the close finishes (chats load then). */
function PaletteItems({
  userId,
  onDone,
  onShowShortcuts,
}: {
  userId: string
  onDone: () => void
  onShowShortcuts: () => void
}) {
  const navigate = useNavigate()
  const { toggleSidebar } = useSidebar()
  const params = useParams({ strict: false })
  const { user } = useRouteContext({ from: "/_authed" })
  const { setTheme } = useTheme()
  const bots = useQuery(hubQueries.bots(userId))
  const rooms = useQuery(hubQueries.rooms(userId))

  const [query, setQuery] = useState("")
  const vectorAction = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)

  const state = { bots: bots.data, rooms: rooms.data }
  const currentBot = state.bots?.find((bot) => bot.id === Number(params.botId)) ?? null
  const vector = state.bots?.find((bot) => bot.kind === "vector") ?? null
  const searching = query.trim().length > 0
  const admin = user.role === "owner" || user.role === "admin"
  const mac = isMacKeyboard()

  async function go(run: () => Promise<void>) {
    onDone()
    await run()
  }

  return (
    <Command>
      <CommandInput
        ref={searchInput}
        placeholder="Search, or ask Vector to set something up…"
        value={query}
        onValueChange={setQuery}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || !searching || !vector) return

          const root = event.currentTarget.closest("[cmdk-root]")
          const items = Array.from(
            root?.querySelectorAll('[cmdk-item]:not([aria-disabled="true"])') ?? [],
          ).filter((item) => !item.closest("[hidden]"))

          if (items.length && items.at(-1)?.getAttribute("aria-selected") !== "true") return

          event.preventDefault()
          event.stopPropagation()
          vectorAction.current?.focus()
        }}
      />
      <CommandList label="Places and actions">
        <CommandEmpty>No results for “{query.trim()}”.</CommandEmpty>
        {vector && !searching ? (
          <CommandGroup heading="Vector">
            <CommandItem
              value="ask vector"
              onSelect={() =>
                void go(() =>
                  navigate({
                    to: "/bots/$botId",
                    params: { botId: vector.id },
                    search: { ask: query.trim() },
                  }),
                )
              }
            >
              <BotAvatar avatar={vector.avatar} size={16} />
              <span className="min-w-0 flex-1 truncate">Ask Vector</span>
            </CommandItem>
          </CommandGroup>
        ) : null}
        <CommandGroup heading="Go to">
          <CommandItem onSelect={() => void go(() => navigate({ to: "/" }))}>
            <House aria-hidden="true" />
            Home
          </CommandItem>
          <CommandItem onSelect={() => void go(() => navigate({ to: "/inbox" }))}>
            <Inbox aria-hidden="true" />
            Inbox
          </CommandItem>
          <CommandItem onSelect={() => void go(() => navigate({ to: "/routines" }))}>
            <CalendarClock aria-hidden="true" />
            Routines
          </CommandItem>
          <CommandItem onSelect={() => void go(() => navigate({ to: "/bots/gallery" }))}>
            <LayoutGrid aria-hidden="true" />
            Bot gallery
          </CommandItem>
          <CommandItem onSelect={() => void go(() => navigate({ to: "/settings" }))}>
            <Settings2 aria-hidden="true" />
            Settings
          </CommandItem>
          {searching
            ? state.bots?.map((bot) => (
                <CommandItem
                  key={`bot-${bot.id}`}
                  value={`bot ${bot.name}`}
                  onSelect={() =>
                    void go(() => navigate({ to: "/bots/$botId", params: { botId: bot.id } }))
                  }
                >
                  <BotAvatar avatar={bot.avatar} size={18} />
                  {bot.name}
                </CommandItem>
              ))
            : null}
          {searching
            ? state.rooms?.map((room) => (
                <CommandItem
                  key={`room-${room.id}`}
                  value={`room ${room.name}`}
                  onSelect={() =>
                    void go(() => navigate({ to: "/rooms/$roomId", params: { roomId: room.id } }))
                  }
                >
                  <UsersRound aria-hidden="true" />
                  {room.name}
                </CommandItem>
              ))
            : null}
        </CommandGroup>
        {searching && currentBot ? <BotChats bot={currentBot} onDone={onDone} /> : null}
        <CommandGroup heading="New">
          <CommandItem onSelect={() => void go(() => navigate({ to: "/bots/new" }))}>
            <Plus aria-hidden="true" />
            New bot
          </CommandItem>
          <CommandItem onSelect={() => void go(() => navigate({ to: "/rooms/new" }))}>
            <UsersRound aria-hidden="true" />
            New room
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="View">
          <CommandItem
            onSelect={() => {
              toggleSidebar()
              onDone()
            }}
          >
            <PanelLeft aria-hidden="true" />
            Show or hide the sidebar
            <CommandShortcut>{shortcutText("mod+b", mac)}</CommandShortcut>
          </CommandItem>
          <CommandItem
            onSelect={() => {
              onDone()
              onShowShortcuts()
            }}
          >
            <Keyboard aria-hidden="true" />
            Keyboard shortcuts
            <CommandShortcut>{shortcutText("mod+/", mac)}</CommandShortcut>
          </CommandItem>
        </CommandGroup>
        {searching ? (
          <CommandGroup heading="Theme">
            {THEMES.map((theme) => (
              <CommandItem
                key={`theme-${theme}`}
                value={`theme ${theme}`}
                onSelect={() => {
                  setTheme(theme)
                  onDone()
                }}
              >
                <Palette aria-hidden="true" />
                Theme: {THEME_NAMES[theme]}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {searching ? (
          <CommandGroup heading="Settings">
            {state.bots?.map((bot) => (
              <CommandItem
                key={`edit-${bot.id}`}
                value={`edit settings ${bot.name}`}
                onSelect={() =>
                  void go(() =>
                    navigate({ to: "/bots/$botId/settings", params: { botId: bot.id } }),
                  )
                }
              >
                <Settings2 aria-hidden="true" />
                Edit {bot.name}
              </CommandItem>
            ))}
            {SETTINGS_SECTIONS.filter((section) => admin || !section.adminOnly).map(
              ({ to, label, icon: Icon }) => (
                <CommandItem
                  key={to}
                  value={`settings ${label}`}
                  onSelect={() => void go(() => navigate({ to }))}
                >
                  <Icon aria-hidden="true" />
                  {label}
                </CommandItem>
              ),
            )}
          </CommandGroup>
        ) : null}
      </CommandList>
      {searching && vector ? (
        <button
          ref={vectorAction}
          type="button"
          className="flex min-w-0 items-center gap-2 border-t border-border-light px-3 py-2 text-left text-md text-muted-foreground hover:text-foreground focus-visible:focus-ring-inset"
          onClick={() =>
            void go(() =>
              navigate({
                to: "/bots/$botId",
                params: { botId: vector.id },
                search: { ask: query.trim() },
              }),
            )
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "ArrowDown") event.stopPropagation()

            if (event.key !== "ArrowUp") return

            event.preventDefault()
            event.stopPropagation()
            searchInput.current?.focus()
          }}
        >
          <BotAvatar avatar={vector.avatar} size={16} />
          <span className="truncate">Ask Vector: “{query.trim()}”</span>
        </button>
      ) : null}
    </Command>
  )
}

/** The open bot's chats, and a new one. */
function BotChats({ bot, onDone }: { bot: Bot; onDone: () => void }) {
  const navigate = useNavigate()
  const chats = useBotThreads(bot.id)

  async function openChat(threadId: number) {
    onDone()
    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: threadId } })
  }

  async function newChat() {
    const thread = await chats.create()

    onDone()
    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: thread.id } })
  }

  return (
    <CommandGroup heading={`${bot.name}'s chats`}>
      <CommandItem value={`new chat ${bot.name}`} onSelect={() => void newChat()}>
        <MessageSquarePlus aria-hidden="true" />
        New chat with {bot.name}
      </CommandItem>
      {chats.error ? (
        <CommandItem forceMount onSelect={() => void chats.retry()}>
          <RotateCcw aria-hidden="true" />
          Couldn't load chats. Try again
        </CommandItem>
      ) : null}
      {chats.threads?.map((thread) => (
        <CommandItem
          key={`chat-${thread.id}`}
          value={`chat ${thread.title ?? "New chat"} ${thread.id}`}
          onSelect={() => void openChat(thread.id)}
        >
          <MessageSquare aria-hidden="true" />
          {thread.title ?? "New chat"}
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
