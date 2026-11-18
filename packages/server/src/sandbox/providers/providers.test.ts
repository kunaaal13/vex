import { afterEach, describe, expect, test } from "bun:test"

import { boxSpec } from "@vex/core/sandbox/spec"
import { errorMessage } from "@vex/core/utils/errors"

import { BOAT_INFO, boatProvider } from "./boat"
import type { JsonValue } from "./http"
import { INSTABOX_INFO, instaboxProvider } from "./instabox"
import { ORBLE_INFO, orbleProvider } from "./orble"

interface Seen {
  method: string
  path: string
  authorization: string | null
  idempotency: string | null
  body: string
}

interface Fake {
  base: string
  seen: Seen[]
}

const SPEC = boxSpec("batch", "ghcr.io/vex/sandbox:1")
const servers: Array<{ stop: () => void }> = []

afterEach(() => {
  for (const server of servers.splice(0)) server.stop()
})

function json(body: JsonValue, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

/** A server that records each call and answers with the handler's response. */
function fakeServer(answer: (seen: Seen) => Response | Promise<Response>): Fake {
  const seen: Seen[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const item = {
        method: request.method,
        path: new URL(request.url).pathname,
        authorization: request.headers.get("authorization"),
        idempotency: request.headers.get("idempotency-key"),
        body: await request.text(),
      }

      seen.push(item)

      return answer(item)
    },
  })

  servers.push(server)

  return { base: `http://localhost:${server.port}`, seen }
}

function bodyOf(seen: Seen | undefined): JsonValue {
  return JSON.parse(seen?.body ?? "null")
}

/** The message a call rejected with, so a failing call is asserted, not swallowed. */
async function rejection<T>(call: Promise<T>): Promise<string> {
  try {
    await call
  } catch (cause) {
    return errorMessage(cause, "no message")
  }

  throw new Error("the call was expected to fail")
}

describe("orbleProvider", () => {
  test("create sends the size under one idempotency key and returns the id", async () => {
    const server = fakeServer(() => json({ box: { id: "bx_1", state: "starting" } }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await provider.create(SPEC, "key-1")).toBe("bx_1")
    expect(server.seen[0]?.method).toBe("POST")
    expect(server.seen[0]?.path).toBe("/v1/boxes")
    expect(server.seen[0]?.authorization).toBe("Bearer tok")
    expect(server.seen[0]?.idempotency).toBe("key-1")
    expect(bodyOf(server.seen[0])).toEqual({
      vcpus: 4,
      memory_gib: 8,
      disk_gib: 40,
      image: "ghcr.io/vex/sandbox:1",
    })
  })

  test("a create that times out adopts the box the provider already made for the key", async () => {
    const boxes = new Map<string, string>()
    let answered = false
    const server = fakeServer((seen) => {
      const key = seen.idempotency ?? ""
      const existing = boxes.get(key)
      const id = existing ?? `bx_${boxes.size + 1}`

      boxes.set(key, id)

      const answer = () =>
        json({ box: { id, state: "starting" } }, existing === undefined ? 201 : 409)

      if (answered) return answer()

      answered = true

      return Bun.sleep(150).then(answer)
    })
    const provider = orbleProvider({ token: "tok", base: server.base, timeoutMs: 50 })

    expect(await provider.create(SPEC, "key-1")).toBe("bx_1")
    expect(server.seen).toHaveLength(2)
    expect(server.seen[0]?.idempotency).toBe("key-1")
    expect(server.seen[1]?.idempotency).toBe("key-1")
  })

  test("a second create with the same key adopts the box instead of making another", async () => {
    const boxes = new Map<string, string>()
    const server = fakeServer((seen) => {
      const key = seen.idempotency ?? ""
      const existing = boxes.get(key)

      if (existing !== undefined) return json({ box: { id: existing, state: "starting" } }, 409)

      const id = `bx_${boxes.size + 1}`

      boxes.set(key, id)

      return json({ box: { id, state: "starting" } })
    })
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await provider.create(SPEC, "key-1")).toBe("bx_1")
    expect(await provider.create(SPEC, "key-1")).toBe("bx_1")
    expect(boxes.size).toBe(1)
  })

  test("a resume refuses a box that is gone instead of reporting it awake", async () => {
    const server = fakeServer(() => new Response("no such box", { status: 404 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.resume("bx_9"))).toContain(
      "left box bx_9 gone after asking for running",
    )
  })

  test("status maps each of Orble's states", async () => {
    const answers: JsonValue[] = [
      { box: { id: "bx_1", state: "running", address: "https://bx1.orble.dev" } },
      { box: { id: "bx_1", state: "suspended" } },
      { box: { id: "bx_1", state: "starting" } },
    ]
    let next = 0
    const server = fakeServer(() => json(answers[next++] ?? null))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await provider.status("bx_1")).toEqual({
      state: "running",
      endpoint: "https://bx1.orble.dev",
    })
    expect(await provider.status("bx_1")).toEqual({ state: "suspended", endpoint: null })
    expect(await provider.status("bx_1")).toEqual({ state: "starting", endpoint: null })
  })

  test("a status the provider no longer has is gone, not an error", async () => {
    const server = fakeServer(() => new Response("no such box", { status: 404 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await provider.status("bx_9")).toEqual({ state: "gone", endpoint: null })
  })

  test("a running box with no address fails instead of reporting an unreachable box", async () => {
    const server = fakeServer(() => json({ box: { id: "bx_1", state: "running" } }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bx_1"))).toContain("running but returned no address")
  })

  test("an address that is not https, or is a metadata service, is refused", async () => {
    const answers: JsonValue[] = [
      { box: { id: "bx_1", state: "running", address: "http://bx1.orble.dev" } },
      { box: { id: "bx_1", state: "running", address: "https://169.254.169.254/latest" } },
    ]
    let next = 0
    const server = fakeServer(() => json(answers[next++] ?? null))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bx_1"))).toContain("non-https address")
    expect(await rejection(provider.status("bx_1"))).toContain("metadata address")
  })

  test("a state we do not know fails and names the field", async () => {
    const server = fakeServer(() => json({ box: { id: "bx_1", state: "hibernating" } }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bx_1"))).toContain("state")
  })

  test("a suspend reads back and refuses a provider that did not put the box down", async () => {
    const answers: JsonValue[] = [
      { box: { id: "bx_1", state: "suspended" } },
      { box: { id: "bx_1", state: "running", address: "https://bx1.orble.dev" } },
    ]
    let next = 0
    const server = fakeServer((seen) =>
      seen.method === "GET" ? json(answers[next++] ?? null) : new Response(null, { status: 204 }),
    )
    const provider = orbleProvider({ token: "tok", base: server.base })

    await provider.suspend("bx_1")
    expect(await rejection(provider.suspend("bx_1"))).toContain(
      "left box bx_1 running after asking for suspended",
    )
    expect(server.seen.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /v1/boxes/bx_1/suspend",
      "GET /v1/boxes/bx_1",
      "POST /v1/boxes/bx_1/suspend",
      "GET /v1/boxes/bx_1",
    ])
  })

  test("a resume that leaves the box starting fails", async () => {
    const server = fakeServer((seen) =>
      seen.method === "GET"
        ? json({ box: { id: "bx_1", state: "starting" } })
        : new Response(null, { status: 204 }),
    )
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.resume("bx_1"))).toContain("after asking for running")
  })

  test("destroy converges on a box the provider no longer has", async () => {
    const server = fakeServer(() => new Response("no such box", { status: 404 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    await provider.destroy("bx_9")
    expect(server.seen[0]?.method).toBe("DELETE")
  })

  test("an id cannot move the path it is put in", async () => {
    const server = fakeServer(() => new Response(null, { status: 204 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    await provider.destroy("../boxes/bx_2")

    expect(server.seen[0]?.path).toBe("/v1/boxes/..%2Fboxes%2Fbx_2")
  })

  test("a base that is not the provider's host is refused before the token is sent", () => {
    expect(() =>
      orbleProvider({ token: "tok", base: "https://not-orble.example.com" }).status("bx_1"),
    ).toThrow("neither https://api.orble.dev nor a loopback fake server")
  })

  test("a suspend on a box that no longer exists converges", async () => {
    const server = fakeServer(() => new Response("no such box", { status: 404 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    await provider.suspend("bx_9")
  })

  test("an error answer is reported with its status and path", async () => {
    const server = fakeServer(() => new Response("provider is down", { status: 500 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.suspend("bx_9"))).toContain("Orble answered 500 to POST")
  })
})

describe("instaboxProvider", () => {
  test("create sends memory in megabytes and returns the machine id", async () => {
    const server = fakeServer(() => json({ machine: { id: "mc_1", status: "created" } }))
    const provider = instaboxProvider({ token: "tok", base: server.base })

    expect(await provider.create(SPEC, "key-2")).toBe("mc_1")
    expect(server.seen[0]?.path).toBe("/1/machines")
    expect(server.seen[0]?.idempotency).toBe("key-2")
    expect(bodyOf(server.seen[0])).toEqual({
      vcpu: 4,
      memory_mb: 8192,
      disk_gb: 40,
      image: "ghcr.io/vex/sandbox:1",
    })
  })

  test("status maps created, started and paused", async () => {
    const answers: JsonValue[] = [
      { machine: { id: "mc_1", status: "started", url: "https://mc1.instabox.dev" } },
      { machine: { id: "mc_1", status: "paused" } },
      { machine: { id: "mc_1", status: "created" } },
    ]
    let next = 0
    const server = fakeServer(() => json(answers[next++] ?? null))
    const provider = instaboxProvider({ token: "tok", base: server.base })

    expect(await provider.status("mc_1")).toEqual({
      state: "running",
      endpoint: "https://mc1.instabox.dev",
    })
    expect(await provider.status("mc_1")).toEqual({ state: "suspended", endpoint: null })
    expect(await provider.status("mc_1")).toEqual({ state: "starting", endpoint: null })
  })

  test("a started machine with no url fails instead of reporting an unreachable box", async () => {
    const server = fakeServer(() => json({ machine: { id: "mc_1", status: "started" } }))
    const provider = instaboxProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("mc_1"))).toContain("started but returned no url")
  })

  test("resume and suspend are start and pause", async () => {
    const server = fakeServer((seen) =>
      seen.method === "GET"
        ? json({ machine: { id: "mc_1", status: "paused" } })
        : new Response(null, { status: 202 }),
    )
    const provider = instaboxProvider({ token: "tok", base: server.base })

    await provider.suspend("mc_1")
    expect(server.seen[0]?.path).toBe("/1/machines/mc_1/pause")
  })

  test("InstaBox has no published paused or overage rate, so neither is invented", () => {
    expect(INSTABOX_INFO.card?.suspendedPerHour).toBeNull()
    expect(INSTABOX_INFO.card?.storagePerGbMonth).toBeNull()
    expect(INSTABOX_INFO.card?.runningPerHour).toBe(0.017)
  })
})

describe("boatProvider", () => {
  test("Boat is marked unverified with no rate card", () => {
    expect(BOAT_INFO.verified).toBe(false)
    expect(BOAT_INFO.card).toBeNull()
  })

  test("create sends the size and returns the box id", async () => {
    const server = fakeServer(() => json({ id: "bt_1", state: "pending" }))
    const provider = boatProvider({ token: "tok", base: server.base })

    expect(await provider.create(SPEC, "key-3")).toBe("bt_1")
    expect(server.seen[0]?.path).toBe("/machines")
    expect(server.seen[0]?.idempotency).toBe("key-3")
    expect(bodyOf(server.seen[0])).toEqual({
      cpu: 4,
      memory_gb: 8,
      disk_gb: 40,
      image: "ghcr.io/vex/sandbox:1",
    })
  })

  test("status maps paused to suspended and running to its endpoint", async () => {
    const answers: JsonValue[] = [
      { id: "bt_1", state: "running", endpoint: "https://bt1.boat.dev" },
      { id: "bt_1", state: "paused" },
    ]
    let next = 0
    const server = fakeServer(() => json(answers[next++] ?? null))
    const provider = boatProvider({ token: "tok", base: server.base })

    expect(await provider.status("bt_1")).toEqual({
      state: "running",
      endpoint: "https://bt1.boat.dev",
    })
    expect(await provider.status("bt_1")).toEqual({ state: "suspended", endpoint: null })
  })

  test("an unknown shape fails and names the field instead of guessing", async () => {
    const server = fakeServer(() => json({ id: "bt_1", state: "running" }))
    const provider = boatProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bt_1"))).toContain("running but returned no endpoint")
  })

  test("a box with no state fails rather than reading as running", async () => {
    const server = fakeServer(() => json({ id: "bt_1" }))
    const provider = boatProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bt_1"))).toContain("state")
  })
})

test("only Orble publishes a suspended rate, so only Orble's boxes suspend", () => {
  expect(ORBLE_INFO.card?.suspendedPerHour).toBe(0)
  expect(INSTABOX_INFO.card?.suspendedPerHour).toBeNull()
})
