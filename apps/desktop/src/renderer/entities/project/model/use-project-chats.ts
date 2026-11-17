import { useQuery } from "@tanstack/react-query"
import type { ProjectChat } from "@vex/core/protocol/projects"

import { hubQueries } from "@/shared/api/hub-queries"

import { chatMarks } from "./chat-marks"

/**
 * A project's chats across every bot, newest first, with `running` and `waiting` kept live from
 * the pushed Inbox between the list's 15 s polls. `query` is the list's own read, for its
 * loading and error states.
 */
export function useProjectChats(userId: string, projectId: number) {
  const query = useQuery(hubQueries.projectChats(userId, projectId))
  const inbox = useQuery(hubQueries.inbox(userId))

  const freshness = { chatsAt: query.dataUpdatedAt, inboxAt: inbox.dataUpdatedAt }
  const chats: ProjectChat[] | undefined = query.data?.map((chat) => ({
    ...chat,
    ...chatMarks(chat, inbox.data ?? [], freshness),
  }))

  return { query, chats }
}
