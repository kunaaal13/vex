import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { PinnedMessage, ThreadSummary } from "@vex/core/chat/schema"
import type { Project } from "@vex/core/projects/schema"

import { ChatLinkTag } from "@/features/chat-link"
import { PinsButton } from "@/features/pinned-messages"
import { type BotThreads } from "@/shared/api/bot-threads"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { BringBack, FileEdit, Folder, MoreHorizontal, Settings, SideChat } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { SidebarTrigger } from "@/shared/ui/sidebar"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ChatSwitcher, NewChatButton } from "./thread-list"

/**
 * The chat's bar: conversation title, quieter bot/project context, and the chat's less
 * frequent actions under More.
 */
export function ChatHeader({
  bot,
  thread,
  chats,
  project,
  busy,
  activity,
  changedFiles,
  onReviewChanges,
  bringingBack,
  onBringBack,
  reopenSide,
  onOpenSide,
  advanced,
  onOpenPin,
}: {
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  /** The project the chat works in, linked beside the bot context. */
  project: Project | undefined
  busy: boolean
  /** The bot's newest action while a turn runs. */
  activity: string
  /** How many files the chat has changed in its folder. */
  changedFiles: number
  /** Opens the chat's changes; null while it has none. */
  onReviewChanges: (() => void) | null
  bringingBack: boolean
  /** Folds a side chat's findings into the chat it came from. */
  onBringBack: () => void
  /** The latest side chat to reopen; unset while one is docked. */
  reopenSide: ThreadSummary | undefined
  onOpenSide: (side: ThreadSummary) => void
  advanced: boolean
  onOpenPin: (pin: PinnedMessage) => void
}) {
  const botId = bot.id

  return (
    <header
      data-app-bar
      className="flex h-(--app-header-height) shrink-0 items-center gap-1 border-b border-border-light bg-background px-3 transition-[padding] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] max-md:pl-1.5"
    >
      <SidebarTrigger className="md:hidden" />
      <nav aria-label="Chat" className="flex min-w-0 flex-1 items-center gap-2 px-1">
        <span className="shrink-0" aria-hidden="true">
          <BotAvatar avatar={bot.avatar} size={24} />
        </span>
        <h1 className="flex min-w-0 flex-1">
          <ChatSwitcher bot={bot} chats={chats} current={thread} />
        </h1>
        {busy ? (
          <output
            className="flex max-w-[25%] min-w-0 shrink-0 items-center gap-1.5 text-2xs text-muted-foreground"
            title={activity}
          >
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
            />
            <span className="truncate max-sm:sr-only">{activity}</span>
          </output>
        ) : null}
      </nav>
      <div className="hidden max-w-[min(20rem,30%)] min-w-0 items-center gap-2 px-2 text-md text-muted-foreground md:flex">
        <span className="min-w-0 truncate" title={bot.name}>
          {bot.name}
        </span>
        {project ? (
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-hover hover:text-foreground focus-visible:focus-ring pointer-coarse:min-h-11"
            title={`${project.name}'s page`}
          >
            <Folder aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">{project.name}</span>
          </Link>
        ) : null}
      </div>
      <NewChatButton bot={bot} chats={chats} />
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              title="More chat actions"
              aria-label="More chat actions"
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 gap-1 p-2">
          {project ? (
            <Button
              variant="ghost"
              size="sm"
              className="justify-start pointer-coarse:min-h-11"
              render={<Link to="/projects/$projectId" params={{ projectId: project.id }} />}
            >
              <Folder aria-hidden="true" />
              <span className="truncate">{project.name}</span>
            </Button>
          ) : null}
          {changedFiles > 0 && onReviewChanges ? (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground hover:text-foreground"
              onClick={onReviewChanges}
            >
              <FileEdit aria-hidden="true" />
              {changedFiles} changed
            </Button>
          ) : null}
          {thread.side ? (
            <IconTooltip
              label="Fold a short note of what you found into the chat it came from"
              side="bottom"
            >
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 text-muted-foreground hover:text-foreground"
                disabled={busy || bringingBack}
                onClick={onBringBack}
              >
                <BringBack aria-hidden="true" />
                Bring back
              </Button>
            </IconTooltip>
          ) : null}
          {reopenSide ? (
            <IconTooltip label="Open the latest side chat" side="bottom">
              <Button
                variant="ghost"
                size="sm"
                className="justify-start text-muted-foreground hover:text-foreground"
                onClick={() => onOpenSide(reopenSide)}
              >
                <SideChat aria-hidden="true" />
                Open side chat
              </Button>
            </IconTooltip>
          ) : null}
          {!thread.side && (advanced || thread.link !== null) ? (
            <div className="flex items-center gap-2">
              <ChatLinkTag botId={botId} threadId={thread.id} link={thread.link} />
              {!thread.link ? (
                <span className="text-xs text-muted-foreground">
                  Follow an issue or pull request
                </span>
              ) : null}
            </div>
          ) : null}
          <PinsButton
            botId={botId}
            botName={bot.name}
            chats={chats.threads ?? []}
            onOpen={onOpenPin}
            showLabel
          />
          <Button
            variant="ghost"
            size="sm"
            className="justify-start text-muted-foreground hover:text-foreground"
            render={<Link to="/bots/$botId/settings" params={{ botId }} />}
          >
            <Settings aria-hidden="true" />
            Bot settings
          </Button>
        </PopoverContent>
      </Popover>
    </header>
  )
}
