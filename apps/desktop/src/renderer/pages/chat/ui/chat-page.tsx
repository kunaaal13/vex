import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { errorMessage } from "@vex/core/shared/errors"

import { useBotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { type SessionUser } from "@/shared/auth/session"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { PageBody } from "@/shared/ui/page-body"
import { SidebarTrigger } from "@/shared/ui/sidebar"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

import { Conversation } from "./conversation"

/** A bot's page: its chats on the left, the open chat on the right. */
export function ChatPage({
  user,
  botId,
  threadId,
  ask,
  at,
}: {
  user: SessionUser
  botId: number
  threadId: number | undefined
  /** Text for the composer, from an "Ask Vector" link. */
  ask?: string | undefined
  /** A message to scroll to once the chat shows it (a pin's seq). */
  at?: number | undefined
}) {
  const botList = useQuery(hubQueries.bots(user.id))
  const chats = useBotThreads(botId)

  const bot = botList.data?.find((candidate) => candidate.id === botId)

  // The asked-for chat if it still exists, else the most recent one that is not a side chat: a
  // `/btw` fork is newer than its parent, and opening it full page would hide the parent.
  const current =
    chats.threads?.find((thread) => thread.id === threadId) ??
    chats.threads?.find((thread) => !thread.side) ??
    chats.threads?.[0] ??
    null

  if ((botList.isError && !bot) || (chats.error && !chats.threads)) {
    return (
      <main data-route-focus className="min-h-0 flex-1 overflow-y-auto">
        <PageBody>
          <ErrorState
            message={errorMessage(botList.error ?? chats.error, "Could not load this chat.")}
            retrying={botList.isFetching}
            onRetry={() => {
              void botList.refetch()
              void chats.retry()
            }}
          />
        </PageBody>
      </main>
    )
  }

  if (!bot) {
    return (
      <main data-route-focus className="min-h-0 flex-1 overflow-y-auto">
        <PageBody>
          {botList.isPending ? (
            <LoadingState />
          ) : (
            <EmptyState
              title="This bot was deleted."
              action={
                <Button variant="outline" size="sm" render={<Link to="/" />}>
                  Go home
                </Button>
              }
            />
          )}
        </PageBody>
      </main>
    )
  }

  return (
    <main data-route-focus className="flex min-h-0 flex-1" aria-label={bot.name}>
      {current ? (
        <Conversation
          key={current.id}
          user={user}
          bot={bot}
          thread={current}
          chats={chats}
          ask={ask}
          at={at}
        />
      ) : (
        <ChatsLoading bot={bot} />
      )}
    </main>
  )
}

/** The bot's page while its chats load: its bar, and the loading line in the chat column. */
function ChatsLoading({ bot }: { bot: Bot }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header
        data-app-bar
        className="flex h-(--app-header-height) shrink-0 items-center gap-1 px-3 max-md:pl-1.5"
      >
        <SidebarTrigger className="md:hidden" />
        <div className="flex min-w-0 items-center gap-2 px-1.5 py-1">
          <span className="shrink-0">
            <BotAvatar avatar={bot.avatar} size={24} />
          </span>
          <h1 className="truncate text-md font-medium" title={bot.name}>
            {bot.name}
          </h1>
        </div>
      </header>
      <div className="mx-auto w-full max-w-(--app-chat-max-width) flex-1 px-4">
        <LoadingState>Loading chats…</LoadingState>
      </div>
    </div>
  )
}
