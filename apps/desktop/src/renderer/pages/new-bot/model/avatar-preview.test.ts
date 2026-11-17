import { describe, expect, test } from "bun:test"

import type { OrbLook } from "@vex/core/protocol/bot-avatars"

import { createAvatarPreview } from "./avatar-preview"

const first: OrbLook = { kind: "orb", preset: "working-1", finish: "stock" }
const second: OrbLook = { kind: "orb", preset: "solving-2", finish: "gold" }
const input = { name: "Scout", role: "Research" }

function setup() {
  let now = 0
  const timers = new Set<{ at: number; callback: () => void }>()
  const calls: { name: string; role: string }[] = []
  const requests: ReturnType<typeof deferred>[] = []
  const controller = createAvatarPreview(
    (value) => {
      calls.push(value)
      const pending = deferred()

      requests.push(pending)

      return pending.promise
    },
    {
      schedule(callback, delay) {
        const timer = { at: now + delay, callback }

        timers.add(timer)

        return () => {
          timers.delete(timer)
        }
      },
    },
  )

  function advance(ms: number) {
    const until = now + ms

    while (true) {
      const next = [...timers].toSorted((a, b) => a.at - b.at)[0]

      if (!next || next.at > until) break

      now = next.at
      timers.delete(next)
      next.callback()
    }

    now = until
  }

  return { controller, calls, requests, advance, timers }
}

function deferred() {
  return Promise.withResolvers<{
    avatar: OrbLook
    source: "byok" | "missing-key" | "unavailable"
  }>()
}

async function settle() {
  await Promise.resolve()
  await Promise.resolve()
}

describe("avatar preview", () => {
  test("requires both a name and description before requesting, including submission", async () => {
    const { controller, calls, advance } = setup()

    for (const incomplete of [
      { name: "Scout", role: "" },
      { name: "", role: "Research" },
      { name: "Scout", role: "   " },
      { name: "   ", role: "Research" },
    ]) {
      controller.update(incomplete)
      advance(1000)
      const failure = await controller.flush(incomplete).catch((cause: Error) => cause.message)

      expect(failure).toBe("Enter a name and description first")
    }

    expect(calls).toHaveLength(0)
    controller.update(input)
    advance(500)
    expect(calls).toEqual([input])
  })

  test("clearing either field cancels pending work and ignores an active response", async () => {
    const { controller, requests, calls, advance } = setup()

    controller.update(input)
    advance(250)
    controller.update({ ...input, role: "" })
    advance(1000)
    expect(calls).toHaveLength(0)
    controller.update(input)
    advance(500)
    controller.update({ ...input, name: "" })
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    advance(1000)
    expect(calls).toHaveLength(1)
    expect(controller.getSnapshot().avatar).toBeNull()
  })

  test("trims, debounces edits, and preserves snapshot identity until actual changes", async () => {
    const { controller, calls, requests, advance } = setup()
    const initial = controller.getSnapshot()
    let notifications = 0
    const unsubscribe = controller.subscribe(() => {
      notifications++
    })

    controller.update({ name: " Scout ", role: " Research " })
    const editing = controller.getSnapshot()

    expect(editing).not.toBe(initial)
    expect(editing.pending).toBe(true)
    advance(499)
    expect(calls).toHaveLength(0)
    controller.update(input)
    advance(1)
    expect(calls).toEqual([input])
    expect(controller.getSnapshot()).toBe(editing)
    requests[0]?.resolve({ avatar: first, source: "missing-key" })
    await settle()
    expect(controller.getSnapshot()).toEqual({
      avatar: first,
      source: "missing-key",
      error: null,
      loading: false,
      pending: false,
    })
    expect(notifications).toBe(2)
    unsubscribe()
    controller.update({ name: "", role: "" })
    expect(notifications).toBe(2)
  })

  test("editing stays muted across keystrokes, debounce and stale results until the latest settles", async () => {
    const { controller, requests, advance } = setup()
    const stages: boolean[] = []

    controller.subscribe(() => stages.push(controller.getSnapshot().pending))
    controller.update(input)
    advance(500)
    controller.update({ ...input, role: "Research papers" })
    advance(100)
    controller.update({ ...input, role: "Research papers carefully" })
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    expect(controller.getSnapshot().pending).toBe(true)
    expect(stages).toEqual([true])
    advance(500)
    requests[1]?.resolve({ avatar: second, source: "byok" })
    await settle()
    expect(controller.getSnapshot().pending).toBe(false)
    expect(stages).toEqual([true, false])
  })

  test("every meaningful edit restarts the quiet period, including generated roles and Undo", () => {
    const { controller, calls, advance } = setup()

    controller.update({ name: "S", role: "" })
    advance(400)
    controller.update({ name: "Scout", role: "" })
    advance(400)
    controller.update(input)
    advance(400)
    controller.update({ ...input, role: "Generated instructions" })
    advance(400)
    controller.update(input)
    advance(499)
    expect(calls).toHaveLength(0)
    advance(1)
    expect(calls).toEqual([input])
  })

  test("an obsolete request finishing early does not skip the latest debounce", async () => {
    const { controller, calls, requests, advance } = setup()

    controller.update(input)
    advance(500)
    controller.update({ ...input, name: "Latest" })
    advance(100)
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    advance(399)
    expect(calls).toHaveLength(1)
    expect(controller.getSnapshot().avatar).toBeNull()
    advance(1)
    expect(calls).toHaveLength(2)
  })

  test("delays loading from request start and never flashes it for quick responses", async () => {
    const { controller, requests, advance } = setup()

    controller.update(input)
    advance(799)
    expect(controller.getSnapshot().loading).toBe(false)
    advance(1)
    expect(controller.getSnapshot().loading).toBe(true)
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    expect(controller.getSnapshot().loading).toBe(false)
    controller.update({ ...input, name: "Other" })
    advance(500)
    requests[1]?.resolve({ avatar: second, source: "unavailable" })
    await settle()
    advance(300)
    expect(controller.getSnapshot()).toEqual({
      avatar: second,
      source: "unavailable",
      error: null,
      loading: false,
      pending: false,
    })
  })

  test("keeps one request in flight and only starts the latest pending draft", async () => {
    const { controller, calls, requests, advance } = setup()

    controller.update(input)
    advance(500)
    controller.update({ ...input, name: "Discard" })
    advance(500)
    controller.update({ ...input, name: "Latest" })
    advance(500)
    expect(calls).toHaveLength(1)
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    expect(controller.getSnapshot().avatar).toBeNull()
    expect(calls.map((call) => call.name)).toEqual(["Scout", "Latest"])
    requests[1]?.resolve({ avatar: second, source: "byok" })
    await settle()
    expect(controller.getSnapshot().avatar).toBe(second)
  })

  test("flush bypasses debounce, shares matching requests, and uses the cached result", async () => {
    const { controller, calls, requests } = setup()

    controller.update(input)
    const one = controller.flush(input)
    const two = controller.flush(input)

    expect(calls).toHaveLength(1)
    requests[0]?.resolve({ avatar: first, source: "byok" })
    expect(await one).toBe(first)
    expect(await two).toBe(first)
    expect(await controller.flush(input)).toBe(first)
    expect(calls).toHaveLength(1)
  })

  test("invalidates flush waiters on edits and retry, including taken cached avatars", async () => {
    const { controller, calls, requests } = setup()
    const old = controller.flush(input)
    const rejected = old.catch((cause: Error) => cause.message)

    controller.update({ ...input, name: "New" })
    expect(await rejected).toBe("Avatar draft changed")
    const latest = controller.flush({ ...input, name: "New" })

    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    requests[1]?.resolve({ avatar: second, source: "byok" })
    await latest
    controller.retry()
    expect(calls).toHaveLength(3)
    expect(controller.getSnapshot().avatar).toBe(second)
    const retry = controller.flush({ ...input, name: "New" })

    requests[2]?.resolve({ avatar: first, source: "byok" })
    expect(await retry).toBe(first)
  })

  test("clears a stale avatar on failure and retries immediately", async () => {
    const { controller, requests, calls } = setup()
    const original = controller.flush(input)

    requests[0]?.resolve({ avatar: first, source: "byok" })
    await original
    const failing = controller.flush({ ...input, name: "Other" })
    const rejected = failing.catch((cause: Error) => cause.message)

    requests[1]?.reject(new Error("offline"))
    expect(await rejected).toBe("offline")
    expect(controller.getSnapshot()).toEqual({
      avatar: null,
      source: null,
      error: "offline",
      loading: false,
      pending: false,
    })
    controller.retry()
    expect(calls).toHaveLength(3)
    expect(controller.getSnapshot().error).toBeNull()
  })

  test("composition suppresses preview requests until composition ends", () => {
    const { controller, calls, advance } = setup()

    controller.update(input)
    advance(200)
    controller.update(input, true)
    advance(1000)
    expect(calls).toHaveLength(0)
    controller.update(input, false)
    advance(499)
    expect(calls).toHaveLength(0)
    advance(1)
    expect(calls).toHaveLength(1)
  })

  test("entering composition invalidates an active request even with unchanged text", async () => {
    const { controller, requests, calls, advance } = setup()

    controller.update(input)
    advance(800)
    expect(controller.getSnapshot().loading).toBe(true)
    controller.update(input, true)
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    expect(controller.getSnapshot()).toEqual({
      avatar: null,
      source: null,
      error: null,
      loading: false,
      pending: true,
    })
    advance(1000)
    expect(calls).toHaveLength(1)
    controller.update(input, false)
    advance(500)
    expect(calls).toHaveLength(2)
  })

  test("empty drafts reset and stale successes and failures cannot revive them", async () => {
    const { controller, requests, advance } = setup()

    controller.update(input)
    advance(500)
    controller.update({ name: " ", role: " " })
    requests[0]?.reject(new Error("stale"))
    await settle()
    expect(controller.getSnapshot()).toEqual({
      avatar: null,
      source: null,
      error: null,
      loading: false,
      pending: false,
    })
    expect(controller.flush({ name: "", role: "" })).rejects.toThrow("Enter")
  })

  test("dispose rejects waiters, clears timers, and never runs queued work", async () => {
    const { controller, requests, calls, advance, timers } = setup()
    const old = controller.flush(input)
    const rejected = old.catch((cause: Error) => cause.message)

    controller.dispose()
    expect(await rejected).toBe("Avatar draft changed")
    expect(timers.size).toBe(0)
    controller.start()
    controller.update({ ...input, name: "New" })
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    advance(1000)
    expect(calls).toHaveLength(1)
    expect(controller.getSnapshot().avatar).toBeNull()
    expect(controller.flush(input)).rejects.toThrow("stopped")
  })

  test("StrictMode stop/start invalidates old work but preserves single flight", async () => {
    const { controller, requests, calls, advance } = setup()

    controller.update(input)
    advance(500)
    controller.stop()
    controller.start()
    advance(500)
    expect(calls).toHaveLength(1)
    requests[0]?.resolve({ avatar: first, source: "byok" })
    await settle()
    expect(controller.getSnapshot().avatar).toBeNull()
    expect(calls).toHaveLength(2)
    requests[1]?.resolve({ avatar: second, source: "byok" })
    await settle()
    expect(controller.getSnapshot().avatar).toBe(second)
  })
})
