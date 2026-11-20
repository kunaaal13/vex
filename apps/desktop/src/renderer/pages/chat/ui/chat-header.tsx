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
 * The chat's bar: where it sits (project, bot, chat), what the bot is doing, and the chat's less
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
  /** The project the chat works in; its breadcrumb starts there. */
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
      className="flex h-(--app-header-height) shrink-0 items-center gap-1 px-3 transition-[padding] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] max-md:pl-1.5"
    >
      <SidebarTrigger className="md:hidden" />
      <nav aria-label="Chat" className="flex min-w-0 flex-1 items-center gap-1">
        {project ? (
          <>
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              className="flex min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 py-1 text-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              title={`${project.name}'s page`}
            >
              <Folder aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">{project.name}</span>
            </Link>
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
          </>
        ) : null}
        <div className="flex max-w-[35%] min-w-0 items-center gap-2 px-1.5 py-1">
          <span className="shrink-0">
            <BotAvatar avatar={bot.avatar} size={24} />
          </span>
          <h1 className="truncate text-md font-medium" title={bot.name}>
            {bot.name}
          </h1>
        </div>
        <span aria-hidden="true" className="text-muted-foreground">
          /
        </span>
        <ChatSwitcher bot={bot} chats={chats} current={thread} />
        {busy ? (
          <output
            key={activity}
            className="flex min-w-0 animate-in items-center gap-1.5 truncate pl-1 text-2xs text-muted-foreground fade-in"
          >
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-info"
            />
            <span className="truncate">{activity}</span>
          </output>
        ) : null}
      </nav>
      <NewChatButton bot={bot} chats={chats} />
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 rounded-full border border-border-light bg-secondary px-3 text-[13px] text-muted-foreground transition-colors duration-150 hover:text-foreground aria-expanded:bg-selection aria-expanded:text-foreground sm:h-8"
              aria-label="More chat actions"
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
          <span className="hidden sm:inline">More</span>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 gap-1 p-2">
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
