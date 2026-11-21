import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { PinnedMessage, ThreadSummary } from "@vex/core/chat/schema"
import type { Project } from "@vex/core/projects/schema"

import { useChatActions } from "@/features/chat-actions"
import { ChatLinkTag } from "@/features/chat-link"
import { PinsButton } from "@/features/pinned-messages"
import { type BotThreads } from "@/shared/api/bot-threads"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import {
  BringBack,
  FileEdit,
  Folder,
  MoreHorizontal,
  Pencil,
  Settings2,
  SideChat,
  Trash2,
} from "@/shared/ui/icons"
import { SidebarTrigger } from "@/shared/ui/sidebar"
import { StatusDot } from "@/shared/ui/status-chip"

import { titleOf } from "../model/thread-groups"
import { ChatSwitcher, NewChatButton } from "./thread-list"

/**
 * The chat's bar: where it sits (project, bot, chat), what the bot is doing, the chat's pins and
 * link, New chat, and the chat's less frequent actions under More.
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
  const actions = useChatActions(botId)

  const chatRef = {
    threadId: thread.id,
    title: titleOf(thread),
    worktree: thread.project?.environment === "worktree",
    branch: thread.project?.branch ?? null,
  }
  const reviewChanges = changedFiles > 0 ? onReviewChanges : null

  return (
    <header
      data-app-bar
      className="flex h-(--app-header-height) shrink-0 items-center gap-1 px-3 max-md:pl-1.5"
    >
      <SidebarTrigger className="md:hidden" />
      <nav aria-label="Chat" className="flex min-w-0 flex-1 items-center gap-1">
        {project ? (
          <>
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              className="flex min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 py-1 text-md text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring"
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
        {/* Visual only: ReplyAnnouncement tells screen readers what the bot is doing. It fades in
            once per turn, not on every new action. */}
        {busy ? (
          <span
            aria-hidden="true"
            className="flex min-w-0 animate-in items-center gap-1.5 pl-1 text-2xs text-muted-foreground fade-in"
          >
            <StatusDot tone="running" pulse />
            <span className="truncate">{activity}</span>
          </span>
        ) : null}
      </nav>
      {!thread.side && (advanced || thread.link !== null) ? (
        <ChatLinkTag botId={botId} threadId={thread.id} link={thread.link} />
      ) : null}
      <PinsButton botId={botId} botName={bot.name} chats={chats.threads ?? []} onOpen={onOpenPin} />
      <NewChatButton bot={bot} chats={chats} />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 rounded-full border border-border-light bg-secondary px-2.5 text-muted-foreground hover:text-foreground aria-expanded:bg-selection aria-expanded:text-foreground max-sm:w-7 max-sm:px-0"
              aria-label="More chat actions"
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
          <span className="max-sm:hidden">More</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => void actions.rename(chatRef)}>
            <Pencil aria-hidden="true" />
            Rename chat…
          </DropdownMenuItem>
          {reviewChanges ? (
            <DropdownMenuItem onSelect={reviewChanges}>
              <FileEdit aria-hidden="true" />
              Review changes ({changedFiles} {changedFiles === 1 ? "file" : "files"})
            </DropdownMenuItem>
          ) : null}
          {thread.side ? (
            <DropdownMenuItem disabled={busy || bringingBack} onSelect={onBringBack}>
              <BringBack aria-hidden="true" className="self-start" />
              <span className="grid gap-0.5">
                Bring back
                <span className="text-xs text-muted-foreground">
                  Fold a short note of what you found into the chat it came from.
                </span>
              </span>
            </DropdownMenuItem>
          ) : null}
          {reopenSide ? (
            <DropdownMenuItem onSelect={() => onOpenSide(reopenSide)}>
              <SideChat aria-hidden="true" />
              Open the latest side chat
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<Link to="/bots/$botId/settings" params={{ botId }} />}>
            <Settings2 aria-hidden="true" />
            Bot settings
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void actions.remove(chatRef)}>
            <Trash2 aria-hidden="true" />
            Delete chat…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
