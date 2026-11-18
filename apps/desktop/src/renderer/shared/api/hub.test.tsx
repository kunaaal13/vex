import { afterAll, afterEach, expect, mock, test } from "bun:test"

import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query"
import { act, cleanup, render } from "@testing-library/react"
import { errorMessage } from "@vex/core/shared/errors"
import { type ReactNode, type RefObject, StrictMode } from "react"

import { botKeys } from "./bot-keys"
import { hubKeys } from "./hub-keys"

interface TransportOptions {
  name: string
  onOpen: () => void
  onMessage: (event: MessageEvent) => void
}

/** Every hub call these tests answer resolves with `null`. */
interface PendingCall {
  method: string
  resolve: (value: null) => void
}

interface FakeHubSocket {
  options: TransportOptions | null
  calls: PendingCall[]
  open: () => void
  reply: (method: string, value: null) => Promise<void>
}

/** Fake UserHub socket: records calls, lets each test open it and answer calls. */
const socket: FakeHubSocket = {
  options: null,
  calls: [],
  open() {
    act(() => socket.options?.onOpen())
  },
  async reply(method, value) {
    const call = socket.calls.find((entry) => entry.method === method)

    if (!call) throw new Error(`No pending ${method} call`)

    await act(async () => call.resolve(value))
  },
}

const transport = {
  ready: Promise.resolve(),
  call: (method: string) =>
    new Promise((resolve) => {
      socket.calls.push({ method, resolve })
    }),
}

/**
 * `agents/react` opens its own socket and takes no transport, so the module is the only seam.
 * The mock is restored when this file ends rather than standing in for the package afterwards.
 */
void mock.module("agents/react", () => ({
  useAgent: (options: TransportOptions) => {
    socket.options = options

    return transport
  },
}))

const { HubProvider, useHubActions } = await import("./hub")

type Hub = ReturnType<typeof useHubActions>

const clients: QueryClient[] = []

afterAll(() => {
  mock.restore()
})

afterEach(() => {
  cleanup()
  socket.options = null
  socket.calls = []

  for (const client of clients.splice(0)) client.clear()
})

function newClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  })

  clients.push(client)

  return client
}

function mount(client: QueryClient, userId: string, wrap = (node: ReactNode) => node) {
  const hub: RefObject<Hub | null> = { current: null }

  function Probe() {
    hub.current = useHubActions()

    return null
  }

  const tree = (id: string) =>
    wrap(
      <QueryClientProvider client={client}>
        <HubProvider userId={id}>
          <Probe />
        </HubProvider>
      </QueryClientProvider>,
    )

  const view = render(tree(userId))

  return { hub, rerender: (id: string) => view.rerender(tree(id)), unmount: view.unmount }
}

/** Seeds an empty cached list with an active observer whose refetch never settles. */
function observe(client: QueryClient, queryKey: readonly unknown[], age = 0) {
  client.setQueryData(queryKey, [], { updatedAt: Date.now() - age })

  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () => new Promise<never>(() => {}),
  })

  return observer.subscribe(() => {})
}

const nextTick = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

test("a command resolves after its write and invalidates only its resources", async () => {
  const client = newClient()
  const bots = hubKeys.resource("alice", "bots")
  const skills = hubKeys.resource("alice", "skills")
  const stop = [observe(client, bots), observe(client, skills)]
  const { hub } = mount(client, "alice")
  const update = hub.current?.actions.updateBot({ botId: 1, name: "Ada" })

  await act(async () => {})
  await socket.reply("updateBot", null)

  // The bots refetch never settles; the command still resolves.
  expect(await update).toBeNull()
  expect(client.getQueryState(bots)?.isInvalidated).toBe(true)
  expect(client.getQueryState(skills)?.isInvalidated).toBe(false)

  for (const unsubscribe of stop) unsubscribe()
})

test("deleteBot leaves caches alone until forgetBot drops the bot and refreshes the roster", async () => {
  const client = newClient()
  const bots = hubKeys.resource("alice", "bots")
  const routines = ["account", "alice", "bot", 7, "routines"]

  client.setQueryData(bots, [{ id: 7 }])
  client.setQueryData(routines, [])
  client.setQueryData(botKeys.changesPatch("alice", 7, 42), { patch: "private", chatPatch: "" })
  client.setQueryData(botKeys.changesPatch("alice", 8, 42), { patch: "other", chatPatch: "" })

  const { hub } = mount(client, "alice")
  const removal = hub.current?.actions.deleteBot(7)

  await act(async () => {})
  await socket.reply("deleteBot", null)
  await removal

  expect(client.getQueryState(bots)?.isInvalidated).toBe(false)

  await act(async () => hub.current?.forgetBot(7))

  expect(client.getQueryData(routines)).toBeUndefined()
  expect(client.getQueryData(botKeys.changesPatch("alice", 7, 42))).toBeUndefined()
  expect(client.getQueryData(botKeys.changesPatch("alice", 8, 42))).toEqual({
    patch: "other",
    chatPatch: "",
  })
  expect(client.getQueryState(bots)?.isInvalidated).toBe(true)
})

test("the first open trusts fresh loader data; a reconnect re-reads all but static catalogs", async () => {
  const client = newClient()
  const bots = hubKeys.resource("alice", "bots")
  const rooms = hubKeys.resource("alice", "rooms")
  const models = [...hubKeys.resource("alice", "models"), "openai"]

  const stop = [
    observe(client, bots),
    observe(client, rooms, 60_000),
    observe(client, models, 60_000),
  ]

  mount(client, "alice")
  socket.open()

  expect(client.getQueryState(bots)?.isInvalidated).toBe(false)
  expect(client.getQueryState(rooms)?.isInvalidated).toBe(true)
  expect(client.getQueryState(models)?.isInvalidated).toBe(false)

  socket.open()

  expect(client.getQueryState(bots)?.isInvalidated).toBe(true)
  expect(client.getQueryState(models)?.isInvalidated).toBe(false)

  for (const unsubscribe of stop) unsubscribe()
})

test("after unmount, commands are refused and frames are ignored", async () => {
  const client = newClient()
  const inbox = hubKeys.resource("alice", "inbox")
  const { hub, unmount } = mount(client, "alice")
  const options = socket.options
  const actions = hub.current?.actions

  unmount()
  client.setQueryData(inbox, ["kept"])
  options?.onMessage(
    new MessageEvent("message", { data: JSON.stringify({ type: "inbox", items: [] }) }),
  )

  expect(client.getQueryData(inbox)).toEqual(["kept"])

  const refusal = await actions?.updateBot({ botId: 1, name: "Ada" }).then(
    () => "sent",
    (cause: unknown) => errorMessage(cause, "refused"),
  )

  expect(refusal).toContain("Sign in again")
})

test("switching accounts discards the previous account's cache only", async () => {
  const client = newClient()
  const alice = hubKeys.resource("alice", "skills")
  const bob = hubKeys.resource("bob", "skills")
  const { rerender } = mount(client, "alice")

  client.setQueryData(alice, ["private"])
  client.setQueryData(bob, ["bob"])
  rerender("bob")
  await nextTick()

  expect(client.getQueryData(alice)).toBeUndefined()
  expect(client.getQueryData(bob)).toEqual(["bob"])
})

test("StrictMode's effect replay keeps the cache a loader filled", async () => {
  const client = newClient()
  const skills = hubKeys.resource("alice", "skills")

  client.setQueryData(skills, ["loaded"])
  mount(client, "alice", (node) => <StrictMode>{node}</StrictMode>)
  await nextTick()

  expect(client.getQueryData(skills)).toEqual(["loaded"])
})
