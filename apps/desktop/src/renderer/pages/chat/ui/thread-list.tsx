import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { lazy, Suspense, useState } from "react"

import type { BotThreads } from "@/shared/api/bot-threads"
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
  const currentTitle = describeThread(current)

  useHotkey("mod+j", () => setOpen((value) => !value))

  return (
    <>
      <IconTooltip label="Switch chat (⌘J)" side="bottom">
        <Button
          variant="ghost"
          size="sm"
          className="h-6 max-w-full min-w-0 shrink justify-start gap-1 px-1.5 font-medium text-foreground sm:h-6"
          title={currentTitle.title}
          aria-label={`Switch chat: ${currentTitle.title}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <span className="truncate">{currentTitle.title}</span>
          {currentTitle.kind ? (
            <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-3xs">
              {currentTitle.kind}
            </span>
          ) : null}
          <ChevronsUpDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
        </Button>
      </IconTooltip>
      {open ? (
        <Suspense fallback={null}>
          <ChatSwitcherDialog
            bot={bot}
            chats={chats}
            currentId={current.id}
            open={open}
            onOpenChange={setOpen}
          />
        </Suspense>
      ) : null}
    </>
  )
}

/** Starts a fresh chat with the bot and opens it. */
export function NewChatButton({ bot, chats }: { bot: Bot; chats: BotThreads }) {
  const navigate = useNavigate()

  async function newChat() {
    const thread = await chats.create()

    await navigate({ to: "/bots/$botId", params: { botId: bot.id }, search: { thread: thread.id } })
  }

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      title="New chat"
      aria-label="New chat"
      data-analytics-action="new_chat"
      onClick={() => void newChat()}
    >
      <Plus aria-hidden="true" />
    </Button>
  )
}
