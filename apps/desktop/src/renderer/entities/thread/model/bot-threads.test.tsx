import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { sideQuestion } from "@vex/core/chat/side-chats"
import type { ReactNode } from "react"

import { BotConnectionsContext } from "@/shared/api/bot-connection"
import { reconcileBotMessage, refreshBotSnapshots } from "@/shared/api/bot-realtime"
import { createBotSocketPool } from "@/shared/api/bot-socket-pool"
import { useMessageDraft } from "@/shared/hooks/use-message-draft"
import { TestBotSocket } from "@/tests/bot-socket"

import { useBotThreads } from "./bot-threads"

afterEach(cleanup)

test("multiple chat-list observers share one read even if its original observer unmounts", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const socket = new TestBotSocket()
  let connects = 0

  const pool = createBotSocketPool("alice", {
    connect: () => {
      connects += 1

      return socket
    },
    onOpen: (botId, first) => refreshBotSnapshots(client, "alice", botId, first),
    onMessage: (botId, message) => reconcileBotMessage(client, "alice", botId, message),
  })

  const value = { userId: "alice", pool }

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
      </QueryClientProvider>
    )
  }

  const first = renderHook(() => useBotThreads(1), { wrapper: Wrapper })
  const second = renderHook(() => useBotThreads(1), { wrapper: Wrapper })

  act(() => socket.open())
  expect(connects).toBe(1)
  expect(socket.calls.filter((call) => call.method === "listThreads")).toHaveLength(1)
  first.unmount()
  await act(async () => {
    socket.reply("listThreads", [])
  })
  await waitFor(() => expect(second.result.current.threads).toEqual([]))
  // The first open does not refetch the read already queued on the socket.
  expect(socket.calls.filter((call) => call.method === "listThreads")).toHaveLength(0)
  expect(second.result.current.error).toBeNull()
  second.unmount()
  pool.close()
  client.clear()
})

test("an explicit side-question retry keeps its request ID and never clears newer text", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const socket = new TestBotSocket()
  const pool = createBotSocketPool("alice", { connect: () => socket })
  const value = { userId: "alice", pool }

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
      </QueryClientProvider>
    )
  }

  const { result, unmount } = renderHook(
    () => {
      const chats = useBotThreads(1)

      return useMessageDraft("alice", "bot:1:23", async (text, _files, clientId) => {
        const question = sideQuestion(text)

        if (question) await chats.openSide(23, question, clientId)
      })
    },
    { wrapper: Wrapper },
  )

  act(() => socket.open())
  await act(async () => socket.reply("listThreads", []))
  act(() => result.current.setDraft("/btw keep this question"))

  let sending: Promise<boolean> | undefined

  act(() => {
    sending = result.current.submit([])
  })
  const first = socket.calls.find((call) => call.method === "openSideChat")

  if (!first) throw new Error("Expected first side-chat request")

  expect(first.args).toEqual([
    expect.objectContaining({
      threadId: 23,
      text: "keep this question",
      requestId: expect.any(String),
    }),
  ])

  await act(async () => {
    first.reject(new Error("fetch failed"))
    expect(await sending).toBe(false)
  })
  expect(result.current.draft).toBe("/btw keep this question")
  expect(socket.calls.filter((call) => call.method === "openSideChat")).toHaveLength(1)

  socket.calls = socket.calls.filter((call) => call !== first)
  act(() => {
    sending = result.current.submit([])
  })
  const retry = socket.calls.find((call) => call.method === "openSideChat")

  expect(retry?.args).toEqual(first.args)
  expect(await result.current.submit([])).toBe(false)
  act(() => result.current.setDraft("newer typing"))
  await act(async () => {
    socket.reply("openSideChat", { id: 24 })
    expect(await sending).toBe(true)
  })
  expect(result.current.draft).toBe("newer typing")

  act(() => result.current.setDraft(""))
  unmount()
  pool.close()
  client.clear()
})
