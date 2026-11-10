import { afterEach, describe, expect, test } from "bun:test"

import { QueryClient, QueryObserver } from "@tanstack/react-query"

import { discardAccountCache } from "./account-cache"
import { hubInvalidations } from "./hub-invalidation"
import { hubKeys } from "./hub-keys"
import { reconcileHubMessage } from "./hub-realtime"

const clients: QueryClient[] = []

function client() {
  const result = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  })

  clients.push(result)

  return result
}

afterEach(() => {
  for (const cache of clients.splice(0)) cache.clear()
})

describe("hub cache ownership", () => {
  test("a late snapshot read cannot roll back a newer broadcast", async () => {
    const cache = client()

    const queryKey = hubKeys.resource("alice", "inbox")

    const pending = Promise.withResolvers<string[]>()

    const read = cache.query({ queryKey, queryFn: () => pending.promise }).catch(() => null)

    reconcileHubMessage(cache, "alice", { type: "inbox", items: [] })
    pending.resolve(["stale"])
    await read

    expect(cache.getQueryData(queryKey)).toEqual([])
  })

  test("broadcasts affect only their account and resource", () => {
    const cache = client()

    const skills = hubKeys.resource("alice", "skills")

    const otherInbox = hubKeys.resource("bob", "inbox")

    cache.setQueryData(skills, ["skill"])
    cache.setQueryData(otherInbox, ["bob"])
    reconcileHubMessage(cache, "alice", { type: "inbox", items: [] })

    expect(cache.getQueryData(skills)).toEqual(["skill"])
    expect(cache.getQueryState(skills)?.isInvalidated).toBe(false)
    expect(cache.getQueryData(otherInbox)).toEqual(["bob"])
  })

  test("malformed and SDK frames cannot replace resource data", () => {
    const cache = client()

    const key = hubKeys.resource("alice", "inbox")

    cache.setQueryData(key, ["keep"])
    reconcileHubMessage(cache, "alice", { type: "inbox", items: [{ invalid: true }] })
    reconcileHubMessage(cache, "alice", { type: "rpc", result: [] })

    expect(cache.getQueryData(key)).toEqual(["keep"])
  })

  test("setup changes mark only that account's caches stale", () => {
    const cache = client()

    const alice = hubKeys.resource("alice", "skills")

    const bob = hubKeys.resource("bob", "skills")

    cache.setQueryData(alice, [])
    cache.setQueryData(bob, [])
    reconcileHubMessage(cache, "alice", { type: "setup-changed" })

    expect(cache.getQueryState(alice)?.isInvalidated).toBe(true)
    expect(cache.getQueryState(bob)?.isInvalidated).toBe(false)
  })

  test("loader and mounted observers share one fresh read", async () => {
    const cache = client()

    let reads = 0

    const options = {
      queryKey: hubKeys.resource("alice", "skills"),
      queryFn: async () => {
        reads += 1

        return ["skill"]
      },
    }

    await cache.query(options)
    const observer = new QueryObserver(cache, options)

    const unsubscribe = observer.subscribe(() => {})

    expect(observer.getCurrentResult().data).toEqual(["skill"])
    expect(reads).toBe(1)
    unsubscribe()
  })

  test("leaving an account cancels late reads without removing another account", async () => {
    const cache = client()

    const alice = hubKeys.resource("alice", "skills")

    const bob = hubKeys.resource("bob", "skills")

    const pending = Promise.withResolvers<string[]>()

    const read = cache.query({ queryKey: alice, queryFn: () => pending.promise }).catch(() => null)

    cache.setQueryData(bob, ["bob"])
    discardAccountCache(cache, "alice")
    pending.resolve(["private"])
    await read

    expect(cache.getQueryData(alice)).toBeUndefined()
    expect(cache.getQueryData(bob)).toEqual(["bob"])
  })

  test("mutation invalidation stays resource-specific", () => {
    expect(hubInvalidations.updateBot).toEqual(["bots"])
    expect(hubInvalidations.deleteSkill).toEqual(["skills", "bots"])
    expect(hubInvalidations.setApiKey).not.toContain("rooms")
  })
})
