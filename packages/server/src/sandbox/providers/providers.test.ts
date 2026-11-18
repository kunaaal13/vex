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
function fakeServer(answer: (seen: Seen) => Response): Fake {
  const seen: Seen[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const item = {
        method: request.method,
        path: new URL(request.url).pathname,
        authorization: request.headers.get("authorization"),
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
  test("create sends the size in Orble's fields and returns its id", async () => {
    const server = fakeServer(() => json({ box: { id: "bx_1", state: "starting" } }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await provider.create(SPEC)).toBe("bx_1")
    expect(server.seen[0]?.method).toBe("POST")
    expect(server.seen[0]?.path).toBe("/v1/boxes")
    expect(server.seen[0]?.authorization).toBe("Bearer tok")
    expect(bodyOf(server.seen[0])).toEqual({
      vcpus: 4,
      memory_gib: 8,
      disk_gib: 40,
      image: "ghcr.io/vex/sandbox:1",
    })
  })

  test("status maps each of Orble's states", async () => {
    const answers: JsonValue[] = [
      { box: { id: "bx_1", state: "running", address: "http://10.0.0.4:8080" } },
      { box: { id: "bx_1", state: "suspended" } },
      { box: { id: "bx_1", state: "starting" } },
    ]
    let next = 0
    const server = fakeServer(() => json(answers[next++] ?? null))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await provider.status("bx_1")).toEqual({
      state: "running",
      endpoint: "http://10.0.0.4:8080",
    })
    expect(await provider.status("bx_1")).toEqual({ state: "suspended", endpoint: null })
    expect(await provider.status("bx_1")).toEqual({ state: "starting", endpoint: null })
  })

  test("a running box with no address fails instead of reporting an unreachable box", async () => {
    const server = fakeServer(() => json({ box: { id: "bx_1", state: "running" } }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bx_1"))).toContain("running but returned no address")
  })

  test("a state we do not know fails and names the field", async () => {
    const server = fakeServer(() => json({ box: { id: "bx_1", state: "hibernating" } }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.status("bx_1"))).toContain("state")
  })

  test("resume, suspend and destroy hit their own endpoints", async () => {
    const server = fakeServer(() => new Response(null, { status: 204 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    await provider.resume("bx_1")
    await provider.suspend("bx_1")
    await provider.destroy("bx_1")

    expect(server.seen.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /v1/boxes/bx_1/resume",
      "POST /v1/boxes/bx_1/suspend",
      "DELETE /v1/boxes/bx_1",
    ])
  })

  test("an error answer is reported with its status and path", async () => {
    const server = fakeServer(() => new Response("no such box", { status: 404 }))
    const provider = orbleProvider({ token: "tok", base: server.base })

    expect(await rejection(provider.suspend("bx_9"))).toContain("Orble answered 404 to POST")
  })
})

describe("instaboxProvider", () => {
  test("create sends memory in megabytes and returns the machine id", async () => {
    const server = fakeServer(() => json({ machine: { id: "mc_1", status: "created" } }))
    const provider = instaboxProvider({ token: "tok", base: server.base })

    expect(await provider.create(SPEC)).toBe("mc_1")
    expect(server.seen[0]?.path).toBe("/1/machines")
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
    const server = fakeServer(() => new Response(null, { status: 202 }))
    const provider = instaboxProvider({ token: "tok", base: server.base })

    await provider.resume("mc_1")
    await provider.suspend("mc_1")

    expect(server.seen.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /1/machines/mc_1/start",
      "POST /1/machines/mc_1/pause",
    ])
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

    expect(await provider.create(SPEC)).toBe("bt_1")
    expect(server.seen[0]?.path).toBe("/machines")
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
