import { useQuery } from "@tanstack/react-query"
import type { ThreadSummary } from "@vex/core/chat/schema"
import type {
  SetChatProjectInput,
  SetChatRunnerInput,
  WorktreeRemoval,
} from "@vex/core/projects/schema"
import type { ApprovalMode } from "@vex/core/rules/schema"
import { useCallback } from "react"

import { useBotStream } from "@/shared/hooks/use-bot-stream"

import { useBotAccount } from "./bot-connection"
import { botLiveKeys } from "./bot-realtime"

/** One shared chat-list snapshot per bot of the signed-in account, reconciled by its socket. */
export function useBotThreads(botId: number) {
  const { userId } = useBotAccount()
  const bot = useBotStream(botId)

  const list = useQuery({
    queryKey: botLiveKeys.threads(userId, botId),
    queryFn: () => bot.query<ThreadSummary[]>("listThreads"),
    staleTime: Infinity,
  })

  const create = useCallback(() => bot.call<ThreadSummary>("createThread"), [bot])

  const rename = useCallback(
    async (threadId: number, title: string) => {
      await bot.call("renameThread", [{ threadId, title }])
    },
    [bot],
  )

  /** A new chat with this one's turns up to `turnId`; returns it. */
  const branch = useCallback(
    (threadId: number, turnId: number) =>
      bot.call<ThreadSummary>("branchThread", [
        { threadId, turnId, requestId: crypto.randomUUID() },
      ]),
    [bot],
  )

  /**
   * `/btw`: a side chat forked from `threadId` with its context, asking `text` there; returns it.
   * The chat itself keeps working.
   */
  const openSide = useCallback(
    (threadId: number, text: string) =>
      bot.call<ThreadSummary>("openSideChat", [
        {
          threadId,
          text,
          requestId: crypto.randomUUID(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      ]),
    [bot],
  )

  /** Folds a short note of what a side chat found into the chat it came from. */
  const bringBack = useCallback(
    async (threadId: number) => {
      await bot.call("bringBack", [{ threadId }])
    },
    [bot],
  )

  /** The composer's approval mode for one chat; the chat list broadcast carries it back. */
  const setApprovalMode = useCallback(
    async (threadId: number, mode: ApprovalMode) => {
      await bot.call("setApprovalMode", [{ threadId, mode }])
    },
    [bot],
  )

  /** Binds a chat without messages to a project (null: the bot's folder, its Home); the list carries it back. */
  const setProject = useCallback(
    async (input: SetChatProjectInput) => {
      await bot.call("setChatProject", [input])
    },
    [bot],
  )

  /** Sets where a chat without messages runs (null: where its bot runs); the list carries it back. */
  const setRunner = useCallback(
    async (input: SetChatRunnerInput) => {
      await bot.call("setChatRunner", [input])
    },
    [bot],
  )

  /** Removes a worktree chat's worktree, and its branch when merged. */
  const removeWorktree = useCallback(
    (threadId: number) =>
      bot.call<WorktreeRemoval>("removeChatWorktree", [{ threadId, deleteBranch: true }]),
    [bot],
  )

  const archive = useCallback(
    async (threadId: number) => {
      await bot.call("archiveThread", [{ threadId }])
    },
    [bot],
  )

  return {
    threads: list.data ?? null,
    error: list.error,
    retry: list.refetch,
    create,
    rename,
    branch,
    openSide,
    bringBack,
    archive,
    setApprovalMode,
    setProject,
    setRunner,
    removeWorktree,
  }
}

/** Chat-list state and commands shared by navigation and conversation controls. */
export type BotThreads = ReturnType<typeof useBotThreads>
