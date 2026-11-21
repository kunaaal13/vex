import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"
import type { RoomMessage, RoomState } from "@vex/core/rooms/schema"
import { isUndefined } from "@vex/core/utils/guards"
import { StrictMode } from "react"

import type { RoomListener, RoomTransport } from "@/shared/api/room-transport"

import { useRoom } from "./room"

interface PendingPage {
  cursor: number
  resolve: (messages: RoomMessage[]) => void
  reject: (cause: Error) => void
}

class TestRoomTransport implements RoomTransport {
  trails: PendingPage[] = []
  earlier: PendingPage[] = []
  newer: PendingPage[] = []
  closes = 0
  reconnects = 0

  constructor(readonly listener: RoomListener) {}

  private page(pages: PendingPage[], cursor: number): Promise<RoomMessage[]> {
    const pending = Promise.withResolvers<RoomMessage[]>()

    pages.push({ cursor, resolve: pending.resolve, reject: pending.reject })

    return pending.promise
  }

  trail(afterId: number) {
    return this.page(this.trails, afterId)
  }
  history(beforeId: number) {
    return this.page(this.earlier, beforeId)
  }
  historyAfter(afterId: number) {
    return this.page(this.newer, afterId)
  }
  async send() {}
  async pin() {}
  reconnect() {
    this.reconnects += 1
  }
  close() {
    this.closes += 1
  }
}

afterEach(cleanup)

function requiredAt<T>(entries: readonly T[], index: number): T {
  const entry = entries[index]

  if (isUndefined(entry))
    throw new Error(`Expected fixture entry at index ${index}, got ${entries.length} entries`)

  return entry
}

function message(id: number): RoomMessage {
  return {
    id,
    botId: null,
    name: "You",
    text: `Message ${id}`,
    at: id,
    failed: false,
    attachments: [],
    views: [],
  }
}

function state(ids: number[]): RoomState {
  return { messages: ids.map(message), pinned: [], working: null }
}

function harness() {
  const connections: TestRoomTransport[] = []
  const names: string[] = []
  const connect = (name: string, listener: RoomListener) => {
    const transport = new TestRoomTransport(listener)

    names.push(name)
    connections.push(transport)

    return transport
  }
  const hook = renderHook(({ userId, roomId }) => useRoom(userId, roomId, { connect }), {
    initialProps: { userId: "alice", roomId: 7 },
  })
  const room = requiredAt(connections, 0)

  act(() => room.listener.onOpen())

  return { ...hook, room, names, connections }
}

test("room history and incoming live messages reconcile without duplicates", async () => {
  const { room, result, names } = harness()

  expect(names).toEqual(["alice:7"])
  act(() => room.listener.onStateUpdate(state([3, 4])))
  act(() => result.current.loadOutline())
  await act(async () => requiredAt(room.trails, 0).resolve([message(1), message(2), message(3)]))
  expect(result.current.hasEarlier).toBe(true)
  let loaded: Promise<void> | undefined

  act(() => {
    loaded = result.current.loadEarlier()
  })
  expect(requiredAt(room.earlier, 0).cursor).toBe(3)
  act(() => room.listener.onStateUpdate(state([4, 5])))
  await act(async () => {
    requiredAt(room.earlier, 0).resolve([message(1), message(2), message(3)])
    await loaded
  })
  expect(result.current.messages.map((item) => item.id)).toEqual([1, 2, 3, 4, 5])
  expect(result.current.outline.map((item) => item.id)).toEqual([1, 2, 3, 4, 5])
  expect(result.current.loadingEarlier).toBe(false)
})

test("cancelled history cannot replace live messages or release a newer pagination request", async () => {
  const { room, result } = harness()

  act(() => room.listener.onStateUpdate(state([5, 6])))
  let oldLoad: Promise<boolean> | undefined
  let newLoad: Promise<void> | undefined

  act(() => {
    oldLoad = result.current.loadThrough(2)
  })
  act(() => result.current.showLatest())
  expect(result.current.loadingEarlier).toBe(false)
  act(() => {
    newLoad = result.current.loadEarlier()
  })
  await act(async () => {
    requiredAt(room.earlier, 0).resolve([message(1), message(2)])
    expect(await oldLoad).toBe(false)
  })
  expect(result.current.loadingEarlier).toBe(true)
  expect(result.current.messages.map((item) => item.id)).toEqual([5, 6])
  await act(async () => {
    requiredAt(room.earlier, 1).resolve([message(3), message(4)])
    await newLoad
  })
  expect(result.current.messages.map((item) => item.id)).toEqual([3, 4, 5, 6])
  expect(result.current.loadingEarlier).toBe(false)
})

test("reconnect retires late outline and history responses", async () => {
  const { room, result } = harness()

  act(() => room.listener.onStateUpdate(state([5, 6])))
  act(() => result.current.loadOutline())
  let oldLoad: Promise<boolean> | undefined

  act(() => {
    oldLoad = result.current.loadThrough(2)
  })
  act(() => {
    room.listener.onClose("lost")
    room.listener.onOpen()
    room.listener.onStateUpdate(state([9, 10]))
  })
  await act(async () => {
    requiredAt(room.trails, 1).resolve([message(8), message(9), message(10)])
    requiredAt(room.trails, 0).resolve([message(1)])
    requiredAt(room.earlier, 0).reject(new Error("Old history failed"))
    expect(await oldLoad).toBe(false)
  })
  expect(result.current.messages.map((item) => item.id)).toEqual([9, 10])
  expect(result.current.outline.some((item) => item.id === 1)).toBe(false)
  expect(result.current.historyError).toBeNull()
  expect(result.current.trailError).toBeNull()
  expect(result.current.loadingEarlier).toBe(false)
})

test("changing accounts closes the old room and clears its state before new state arrives", async () => {
  const { room, result, rerender, connections, names, unmount } = harness()

  act(() => room.listener.onStateUpdate(state([5, 6])))
  act(() => result.current.loadOutline())
  act(() => rerender({ userId: "bob", roomId: 8 }))
  expect(room.closes).toBe(1)
  expect(names).toEqual(["alice:7", "bob:8"])
  expect(result.current.messages).toEqual([])
  expect(result.current.state).toBeNull()
  act(() => room.listener.onStateUpdate(state([99])))
  await act(async () => requiredAt(room.trails, 0).resolve([message(99)]))
  expect(result.current.messages).toEqual([])
  expect(result.current.outline).toEqual([])
  const current = requiredAt(connections, 1)

  act(() => current.listener.onStateUpdate(state([1])))
  expect(result.current.messages.map((item) => item.id)).toEqual([1])
  unmount()
  expect(current.closes).toBe(1)
})

test("paging newer history rejoins the live window without duplicate messages", async () => {
  const { room, result } = harness()

  act(() => room.listener.onStateUpdate(state([5, 6])))
  let jumped: Promise<boolean> | undefined

  act(() => {
    jumped = result.current.loadThrough(2)
  })
  await act(async () => {
    requiredAt(room.earlier, 0).resolve([message(1), message(2)])
    expect(await jumped).toBe(true)
  })
  expect(result.current.history).toBe(true)
  act(() => room.listener.onStateUpdate(state([6, 7])))
  expect(result.current.messages.map((item) => item.id)).toEqual([1, 2])
  let newer: Promise<void> | undefined

  act(() => {
    newer = result.current.loadNewer()
  })
  expect(requiredAt(room.newer, 0).cursor).toBe(2)
  await act(async () => {
    requiredAt(room.newer, 0).resolve([message(3), message(4), message(5), message(6)])
    await newer
  })
  expect(result.current.history).toBe(false)
  expect(result.current.messages.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
})

test("the outline lists the rail's previews, an open history page and the live window once", async () => {
  const { room, result } = harness()

  act(() => room.listener.onStateUpdate(state([9, 10])))
  act(() => result.current.loadOutline())
  await act(async () => requiredAt(room.trails, 0).resolve([message(1), message(9)]))
  let jumped: Promise<boolean> | undefined

  act(() => {
    jumped = result.current.loadThrough(4)
  })
  await act(async () => {
    requiredAt(room.earlier, 0).resolve([message(3), message(4)])
    expect(await jumped).toBe(true)
  })
  expect(result.current.history).toBe(true)
  expect(result.current.messages.map((item) => item.id)).toEqual([3, 4])
  expect(result.current.outline.map((item) => item.id)).toEqual([1, 3, 4, 9, 10])
  // A held message stands in for its preview.
  expect(result.current.outline[1]).toBe(result.current.messages[0])
})

test("the outline is read once the rail asks, and live updates keep it after a reconnect", async () => {
  const { room, result } = harness()

  act(() => room.listener.onStateUpdate(state([4, 5])))
  expect(room.trails).toHaveLength(0)
  // Ids count up from 1, so the window starting at 4 has earlier messages before the outline loads.
  expect(result.current.hasEarlier).toBe(true)

  act(() => result.current.loadOutline())
  act(() => result.current.loadOutline())
  expect(room.trails.map((page) => page.cursor)).toEqual([0])
  await act(async () => requiredAt(room.trails, 0).resolve([1, 2, 3, 4, 5].map(message)))

  act(() => {
    room.listener.onClose("lost")
    room.listener.onOpen()
    room.listener.onStateUpdate(state([5, 6]))
  })
  act(() => result.current.loadOutline())
  expect(room.trails).toHaveLength(1)
  expect(result.current.outline.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6])

  // Message 5 left the live window; the outline still lists it.
  act(() => room.listener.onStateUpdate(state([6, 7])))
  expect(result.current.outline.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
})

test("StrictMode retires its first connection and ignores that connection's late state", () => {
  const connections: TestRoomTransport[] = []
  const connect = (_name: string, listener: RoomListener) => {
    const transport = new TestRoomTransport(listener)

    connections.push(transport)

    return transport
  }
  const { result, unmount } = renderHook(() => useRoom("alice", 7, { connect }), {
    wrapper: StrictMode,
  })

  expect(connections).toHaveLength(2)
  expect(requiredAt(connections, 0).closes).toBe(1)
  act(() => requiredAt(connections, 0).listener.onStateUpdate(state([99])))
  expect(result.current.messages).toEqual([])
  act(() => requiredAt(connections, 1).listener.onStateUpdate(state([1])))
  expect(result.current.messages.map((item) => item.id)).toEqual([1])
  unmount()
  expect(requiredAt(connections, 1).closes).toBe(1)
})

test("the room reports how its socket closed, and a retry reconnects it", () => {
  const { room, result } = harness()

  expect(result.current.connection).toBe("open")
  act(() => room.listener.onClose("lost"))
  expect(result.current.connection).toBe("lost")
  act(() => result.current.reconnect())
  expect(room.reconnects).toBe(1)
  act(() => room.listener.onOpen())
  expect(result.current.connection).toBe("open")
  act(() => room.listener.onClose("ended"))
  expect(result.current.connection).toBe("ended")
})

test("a reconnect that skipped past the outline reads on from where it stopped", async () => {
  const { room, result } = harness()

  act(() => room.listener.onStateUpdate(state([4, 5])))
  act(() => result.current.loadOutline())
  await act(async () => requiredAt(room.trails, 0).resolve([1, 2, 3, 4, 5].map(message)))

  // Messages 6 to 9 came and went while the socket was down.
  act(() => {
    room.listener.onClose("lost")
    room.listener.onOpen()
    room.listener.onStateUpdate(state([10, 11]))
  })
  expect(room.trails.map((page) => page.cursor)).toEqual([0, 5])
  await act(async () => requiredAt(room.trails, 1).resolve([6, 7, 8, 9, 10, 11].map(message)))
  expect(result.current.outline.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})
