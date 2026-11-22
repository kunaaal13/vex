import { useMutation, useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { cn } from "cn"
import { useState } from "react"

import type { BotThreads } from "@/entities/thread"
import { ChatMenu, useChatActions } from "@/features/chat-actions"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useNow } from "@/shared/hooks/use-now"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import { SquarePen } from "@/shared/ui/icons"
import { StatusDot } from "@/shared/ui/status-chip"

import { describeThread, groupByAge, titleOf } from "../model/thread-groups"

/** "3m", "2h", "Tue", "12 Oct": short enough for a list row. */
function ago(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000)

  if (minutes < 1) return "now"

  if (minutes < 60) return `${minutes}m`

  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`

  const date = new Date(at)

  return minutes < 7 * 24 * 60
    ? date.toLocaleDateString(undefined, { weekday: "short" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

/**
 * The bot's chats in a dialog: search, open, start, rename or delete one. Loaded when the switcher
 * first opens, so the command list stays off the chat's first paint.
 */
export function ChatSwitcherDialog({
  bot,
  chats,
  currentId,
  open,
  onOpenChange,
}: {
  bot: Bot
  chats: BotThreads
  currentId: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <CommandDialog
      className="max-h-[min(34rem,72svh)]"
      open={open}
      onOpenChange={onOpenChange}
      title={`${bot.name}'s chats`}
      description="Open, start, rename or delete a chat."
    >
      {/* Stays mounted while the dialog closes, so the panel fades out whole. */}
      <ChatList bot={bot} chats={chats} currentId={currentId} onDone={() => onOpenChange(false)} />
    </CommandDialog>
  )
}

/** What a rename or delete needs to know about a chat. */
const refOf = (thread: ThreadSummary) => ({
  threadId: thread.id,
  title: titleOf(thread),
  worktree: thread.project?.environment === "worktree",
  branch: thread.project?.branch ?? null,
})

function ChatList({
  bot,
  chats,
  currentId,
  onDone,
}: {
  bot: Bot
  chats: BotThreads
  currentId: number
  onDone: () => void
}) {
  const navigate = useNavigate()
  const actions = useChatActions(bot.id)
  const now = useNow(60_000)
  const { userId } = useHubActions()
  const inbox = useQuery(hubQueries.inbox(userId))
  const [query, setQuery] = useState("")
  const create = useMutation({ mutationFn: chats.create, onSuccess: (thread) => open(thread.id) })

  const attention = new Set(
    (inbox.data ?? []).flatMap((item) =>
      item.botId === bot.id && item.kind !== "working" ? [item.threadId] : [],
    ),
  )

  async function open(threadId: number) {
    onDone()
    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: threadId } })
  }

  /** What the shared rename and delete need from a row's chat. */
  const groups = groupByAge(chats.threads ?? [], now)

  return (
    <Command className="min-h-0 flex-1">
      <div className="flex shrink-0 items-center border-b border-border-light [&>[data-slot=command-input-wrapper]]:min-w-0 [&>[data-slot=command-input-wrapper]]:flex-1 [&>[data-slot=command-input-wrapper]]:border-b-0">
        <CommandInput placeholder="Search chats…" value={query} onValueChange={setQuery} />
        <Button
          variant="ghost"
          size="sm"
          className="me-1 min-h-11 gap-1.5 text-muted-foreground hover:text-foreground"
          aria-disabled={create.isPending || undefined}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.stopPropagation()
          }}
          onClick={() => {
            if (!create.isPending) create.mutate()
          }}
        >
          <SquarePen aria-hidden="true" />
          New chat
        </Button>
      </div>
      {create.isError ? (
        <p role="alert" className="shrink-0 px-3 py-2 text-sm text-destructive">
          Could not start a new chat. Try again.
        </p>
      ) : null}
      <CommandList label="Chats" className="max-h-none min-h-0 flex-1">
        <CommandEmpty>{query.trim() ? "No matching chats." : "No chats yet."}</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup key={group.title} heading={group.title}>
            {group.threads.map((thread) => {
              const { kind, title } = describeThread(thread)
              const current = thread.id === currentId
              const unread = attention.has(thread.id) && !current

              // The ⋯ menu sits beside the option, not inside it: an option holds no controls.
              // cmdk unmounts a filtered-out item, and the row hides with it.
              return (
                <div key={thread.id} className="group relative [&:not(:has([cmdk-item]))]:hidden">
                  <CommandItem
                    value={`${titleOf(thread)} ${thread.id}`}
                    onSelect={() => void open(thread.id)}
                    aria-current={current || undefined}
                    check={false}
                    className="flex min-h-11 items-center gap-2 ps-3 pe-12"
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn("line-clamp-2 break-words", current && "font-medium")}
                        title={title}
                      >
                        {title}
                      </span>
                      {kind ? (
                        <span className="block text-2xs text-muted-foreground">{kind}</span>
                      ) : null}
                    </span>
                    {unread ? <StatusDot tone="info" label="New" /> : null}
                    <span
                      className={cn(
                        "shrink-0 text-2xs tabular-nums",
                        current ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {current ? "Current" : ago(thread.lastAt, now)}
                    </span>
                  </CommandItem>
                  <ChatMenu
                    title={titleOf(thread)}
                    onRename={() => void actions.rename(refOf(thread))}
                    onDelete={() => void actions.remove(refOf(thread))}
                    className="absolute end-3 top-1/2 -translate-y-1/2 group-has-[[data-selected=true]]:opacity-100"
                  />
                </div>
              )
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}
