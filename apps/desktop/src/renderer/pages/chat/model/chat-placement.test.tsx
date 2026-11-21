import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { ThreadSummary } from "@vex/core/chat/schema"

import { BotConnectionProvider } from "@/shared/api/bot-connection"
import { useBotThreads } from "@/shared/api/bot-threads"
import { TestBotSocket } from "@/tests/bot-socket"

import { useChatProject } from "./use-chat-project"
import { useChatRunner } from "./use-chat-runner"

afterEach(cleanup)

test("runner and project picks serialize for the same chat, not across chats", async () => {
  const client = new QueryClient()
  const socket = new TestBotSocket()
  const thread = ThreadSummary.parse({ id: 1, title: null, createdAt: 0, lastAt: 0 })
  const other = { ...thread, id: 2 }

  function Picks() {
    const chats = useBotThreads(1)
    const runner = useChatRunner(1, thread, chats)
    const project = useChatProject(1, thread, chats)
    const otherProject = useChatProject(1, other, chats)

    return (
      <>
        <button
          type="button"
          onClick={() => runner.set({ kind: "runner", runnerId: "here" }, true)}
        >
          Pick runner
        </button>
        <button type="button" onClick={() => project.set(10)}>
          Pick project
        </button>
        <button type="button" onClick={() => otherProject.set(20)}>
          Pick project in other chat
        </button>
      </>
    )
  }

  const root = createRootRoute({ component: Outlet })
  const page = createRoute({ getParentRoute: () => root, path: "/", component: Picks })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })

  await router.load()
  render(
    <QueryClientProvider client={client}>
      <BotConnectionProvider userId="fixture" connect={() => socket}>
        <RouterProvider router={router} />
      </BotConnectionProvider>
    </QueryClientProvider>,
  )

  await act(async () => {
    socket.open()
    socket.reply("listThreads", [thread, other])
    screen.getByRole("button", { name: "Pick runner" }).click()
    screen.getByRole("button", { name: /^Pick project$/ }).click()
    screen.getByRole("button", { name: "Pick project in other chat" }).click()
  })

  expect(socket.calls.map(({ method, args }) => [method, args])).toEqual([
    ["setChatRunner", [{ threadId: 1, runner: { kind: "runner", runnerId: "here" } }]],
    ["setChatProject", [{ threadId: 2, projectId: 20, environment: "checkout" }]],
  ])

  await act(async () => {
    socket.reply("setChatProject", null)
    socket.reply("setChatRunner", null)
  })
  expect(socket.calls.map(({ method, args }) => [method, args])).toEqual([
    ["setChatProject", [{ threadId: 1, projectId: 10, environment: "checkout" }]],
  ])

  await act(async () => socket.reply("setChatProject", null))
  await waitFor(() => expect(client.isMutating()).toBe(0))
})
