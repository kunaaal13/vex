import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { errorMessage } from "@vex/core/shared/errors"

import { useBotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { type SessionUser } from "@/shared/auth/session"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"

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
      <div data-route-focus className="grid flex-1 place-content-center gap-3 p-8" role="alert">
        <p>{errorMessage(botList.error ?? chats.error, "Could not load this chat.")}</p>
        <Button
          onClick={() => {
            void botList.refetch()
            void chats.retry()
          }}
        >
          Retry
        </Button>
      </div>
    )
  }

  if (!bot) {
    return (
      <div
        data-route-focus
        className="grid flex-1 place-items-center p-8 text-sm text-muted-foreground"
      >
        {botList.isPending ? (
          <Delayed>Loading…</Delayed>
        ) : (
          <Link to="/bots/new" className="hover:text-foreground">
            This bot no longer exists. Create one
          </Link>
        )}
      </div>
    )
  }

  return (
    <section data-route-focus className="flex min-h-0 flex-1" aria-label={bot.name}>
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
        <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
          <Delayed>Loading chats…</Delayed>
        </div>
      )}
    </section>
  )
}
