import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { PinnedMessage, ThreadSummary } from "@vex/core/chat/schema"
import type { Project } from "@vex/core/projects/schema"

import { type BotThreads } from "@/entities/thread"
import { useChatActions } from "@/features/chat-actions"
import { ChatLinkTag } from "@/features/chat-link"
import { PinsButton } from "@/features/pinned-messages"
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
      className="flex shrink-0 items-center gap-x-1 px-3 @max-3xl:flex-wrap @max-3xl:px-1 @max-3xl:pb-1 @3xl:h-(--app-header-height)"
    >
      <SidebarTrigger className="min-h-11 min-w-11 md:hidden" />
      <nav
        aria-label="Chat"
        className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center @max-3xl:basis-36 @max-3xl:pt-1 @3xl:flex @3xl:gap-1 @max-3xl:[&>button]:col-span-full @max-3xl:[&>button]:h-11 @max-3xl:[&>button]:max-w-full @max-3xl:[&>button]:font-medium @max-3xl:[&>button]:text-foreground"
      >
        <div className="flex min-w-0 items-center gap-1 @max-3xl:pl-1.5 @3xl:contents">
          {project ? (
            <>
              <Link
                to="/projects/$projectId"
                params={{ projectId: project.id }}
                className="flex min-w-0 shrink items-center gap-1.5 rounded-md text-xs text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:focus-ring @max-3xl:min-h-11 @max-3xl:max-w-1/2 @max-3xl:min-w-11 @3xl:px-1.5 @3xl:py-1 @3xl:text-md"
                title={`${project.name}'s page`}
              >
                <Folder aria-hidden="true" className="hidden size-4 shrink-0 @3xl:block" />
                <span className="truncate">{project.name}</span>
              </Link>
              <span aria-hidden="true" className="text-xs text-muted-foreground @3xl:text-md">
                /
              </span>
            </>
          ) : null}
          <div className="flex min-w-0 items-center gap-2 @3xl:max-w-[35%] @3xl:px-1.5 @3xl:py-1">
            <span className="hidden shrink-0 @3xl:block">
              <BotAvatar avatar={bot.avatar} size={24} />
            </span>
            <h1
              className="truncate font-medium @max-3xl:text-xs @max-3xl:text-muted-foreground @3xl:text-md"
              title={bot.name}
            >
              {bot.name}
            </h1>
          </div>
        </div>
        <span aria-hidden="true" className="hidden text-muted-foreground @3xl:block">
          /
        </span>
        {/* Visual only: ReplyAnnouncement tells screen readers what the bot is doing. It fades in
            once per turn, not on every new action. */}
        {busy ? (
          <span
            aria-hidden="true"
            className="flex min-w-0 animate-in items-center gap-1.5 pl-1 text-2xs text-muted-foreground fade-in @max-3xl:max-w-20 @3xl:order-last"
          >
            <StatusDot tone="running" pulse />
            <span className="truncate">{activity}</span>
          </span>
        ) : null}
        <ChatSwitcher bot={bot} chats={chats} current={thread} />
      </nav>
      <div className="flex max-w-full items-center gap-1 @max-3xl:ml-auto @3xl:contents @max-3xl:[&_button]:min-h-11 @max-3xl:[&_button]:min-w-11">
        {!thread.side && (advanced || thread.link !== null) ? (
          <ChatLinkTag botId={botId} threadId={thread.id} link={thread.link} />
        ) : null}
        <PinsButton
          botId={botId}
          botName={bot.name}
          chats={chats.threads ?? []}
          onOpen={onOpenPin}
        />
        <NewChatButton bot={bot} chats={chats} />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1 rounded-full px-2.5 text-muted-foreground hover:text-foreground aria-expanded:bg-selection aria-expanded:text-foreground @max-3xl:w-11 @max-3xl:px-0 @3xl:border-border-light @3xl:bg-secondary"
                aria-label="More chat actions"
              />
            }
          >
            <MoreHorizontal aria-hidden="true" />
            <span className="@max-3xl:hidden">More</span>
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
      </div>
    </header>
  )
}
