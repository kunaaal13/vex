import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { lazy, Suspense, useState } from "react"

import type { BotThreads } from "@/entities/thread"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { Button } from "@/shared/ui/button"
import { ChevronsUpDown, Plus } from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

import { describeThread } from "../model/thread-groups"

const ChatSwitcherDialog = lazy(() =>
  import("./chat-switcher-dialog").then((module) => ({ default: module.ChatSwitcherDialog })),
)

/**
 * The open chat's title in the header; opens the bot's chats in a dialog (search, new chat,
 * rename, delete). ⌘J / Ctrl+J opens it too. The dialog's list loads on first open.
 */
export function ChatSwitcher({
  bot,
  chats,
  current,
}: {
  bot: Bot
  chats: BotThreads
  current: ThreadSummary
}) {
  const [open, setOpen] = useState(false)
  // Mounted from the first open on, so closing keeps the list through the dialog's exit.
  const [loaded, setLoaded] = useState(false)
  const currentTitle = describeThread(current)

  function changeOpen(next: boolean) {
    if (next) setLoaded(true)

    setOpen(next)
  }

  useHotkey("mod+j", () => changeOpen(!open))

  return (
    <>
      <IconTooltip label="Switch chats" description="⌘J" side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="max-w-[min(28rem,50vw)] min-w-0 shrink justify-start gap-1 px-1.5 font-normal text-muted-foreground hover:text-foreground"
          aria-label={`Switch chats: ${currentTitle.title}${currentTitle.kind ? `, ${currentTitle.kind}` : ""}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => changeOpen(true)}
        >
          <span className="truncate">{currentTitle.title}</span>
          {currentTitle.kind ? (
            <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-2xs">
              {currentTitle.kind}
            </span>
          ) : null}
          <ChevronsUpDown className="size-3 shrink-0" aria-hidden="true" />
        </Button>
      </IconTooltip>
      {loaded ? (
        <Suspense fallback={null}>
          <ChatSwitcherDialog
            bot={bot}
            chats={chats}
            currentId={current.id}
            open={open}
            onOpenChange={changeOpen}
          />
        </Suspense>
      ) : null}
    </>
  )
}

/** Starts a fresh chat with the bot and opens it. */
export function NewChatButton({ bot, chats }: { bot: Bot; chats: BotThreads }) {
  const navigate = useNavigate()
  const create = useActionMutation({
    mutationFn: chats.create,
    errorMessage: "Could not start a new chat",
    onSuccess: (thread) =>
      navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: thread.id } }),
  })

  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 gap-1 rounded-full px-2.5 @max-3xl:w-11 @max-3xl:px-0"
      aria-label="New chat"
      aria-disabled={create.isPending || undefined}
      data-analytics-action="new_chat"
      onClick={() => {
        if (!create.isPending) create.mutate()
      }}
    >
      <Plus aria-hidden="true" />
      <span className="@max-3xl:hidden">New chat</span>
    </Button>
  )
}
