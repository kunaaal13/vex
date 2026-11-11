import "../../../tests/browser"
import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"

import { TestBotSocket } from "../../../tests/bot-socket"
import { BotConnectionsContext } from "./bot-connection"
import { reconcileBotMessage, refreshBotSnapshots } from "./bot-realtime"
import { createBotSocketPool } from "./bot-socket-pool"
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

  const first = renderHook(() => useBotThreads("alice", 1), { wrapper: Wrapper })

  const second = renderHook(() => useBotThreads("alice", 1), { wrapper: Wrapper })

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
