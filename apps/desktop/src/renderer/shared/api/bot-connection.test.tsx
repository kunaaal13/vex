import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render } from "@testing-library/react"
import { StrictMode, useEffect } from "react"

import { TestBotSocket } from "@/tests/bot-socket"

import { BotConnectionProvider, useBotAccount } from "./bot-connection"

const sockets: TestBotSocket[] = []

function connectBot() {
  const socket = new TestBotSocket()

  sockets.push(socket)

  return socket
}

/** Leases bot 1's socket for as long as it is mounted, like a chat view. */
function Watcher() {
  const { pool } = useBotAccount()

  useEffect(() => pool.subscribe(1, {}), [pool])

  return null
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  cleanup()
  sockets.length = 0
})

test("StrictMode's double mount keeps the pool alive; a real unmount closes it", async () => {
  const client = new QueryClient()

  const view = render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <BotConnectionProvider userId="alice" connect={connectBot}>
          <Watcher />
        </BotConnectionProvider>
      </QueryClientProvider>
    </StrictMode>,
  )

  await act(tick)
  expect(sockets).toHaveLength(1)
  expect(sockets[0]!.closes).toBe(0)

  view.unmount()
  await act(tick)
  expect(sockets[0]!.closes).toBe(1)
})
