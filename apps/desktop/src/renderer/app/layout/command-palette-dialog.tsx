import { useQuery } from "@tanstack/react-query"
import { useNavigate, useParams, useRouteContext } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { useRef, useState } from "react"

import { useBotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { useTheme } from "@/shared/hooks/use-theme"
import { SETTINGS_SECTIONS } from "@/shared/lib/settings-sections"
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
} from "@/shared/ui/command"
import {
  House,
  Inbox,
  MessageSquare,
  MessageSquarePlus,
  Palette,
  Plus,
  Settings2,
  UsersRound,
} from "@/shared/ui/icons"

/**
 * ⌘K / Ctrl+K: jump anywhere (inbox, bots, rooms, the current bot's chats, settings) or start
 * something new. `open` and `onOpenChange` let the sidebar button open it too.
 */
export function CommandPaletteDialog({
  userId,
  open,
  onOpenChange,
}: {
  userId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      className="rounded-xl shadow-none"
      title="Go to"
      description="Jump to a bot, room, chat or setting, or start something new."
    >
      {open ? <PaletteItems userId={userId} onDone={() => onOpenChange(false)} /> : null}
    </CommandDialog>
  )
}

/** The palette's contents, mounted only while it is open (the current bot's chats load then). */
function PaletteItems({ userId, onDone }: { userId: string; onDone: () => void }) {
  const navigate = useNavigate()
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

  async function go(run: () => Promise<void>) {
    onDone()
    await run()
  }

  return (
    <Command>
      <CommandInput
        ref={searchInput}
        aria-label="Search commands"
        className="text-base sm:text-md"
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
      <CommandList className="overscroll-contain">
        <CommandEmpty>Nothing matches.</CommandEmpty>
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
          Could not load chats. Retry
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
