import { expect, test } from "bun:test"

import { broadcastToSessionSockets } from "./agent-broadcast"

function socket(id: string, active: boolean, fail?: "send" | "close") {
  const sends: (string | ArrayBuffer | ArrayBufferView)[] = []
  const closes: [number | undefined, string | undefined][] = []

  return {
    id,
    active,
    sends,
    closes,
    send(message: string | ArrayBuffer | ArrayBufferView) {
      sends.push(message)

      if (fail === "send") throw new Error("Fixture send failed")
    },
    close(code?: number, reason?: string) {
      closes.push([code, reason])

      if (fail === "close") throw new Error("Fixture close failed")
    },
  }
}

function broadcast(peers: ReturnType<typeof socket>[], without?: string[]): void {
  broadcastToSessionSockets(peers, "fixture state", (peer) => peer.active, without)
}

test("a failing send does not stop delivery to a later socket", () => {
  const broken = socket("broken", true, "send")
  const healthy = socket("healthy", true)

  broadcast([broken, healthy])

  expect(broken.sends).toEqual(["fixture state"])
  expect(healthy.sends).toEqual(["fixture state"])
})

test("an expired socket's failing close does not stop eligible delivery", () => {
  const expired = socket("expired", false, "close")
  const healthy = socket("healthy", true)

  broadcast([expired, healthy])

  expect(expired.closes).toEqual([[1008, "Session ended"]])
  expect(expired.sends).toEqual([])
  expect(healthy.sends).toEqual(["fixture state"])
})

test("a broadcast still fails when every attempted socket operation throws", () => {
  const expired = socket("expired", false, "close")
  const broken = socket("broken", true, "send")

  expect(() => broadcast([expired, broken])).toThrow("Could not deliver the broadcast")
  expect(expired.closes).toHaveLength(1)
  expect(broken.sends).toEqual(["fixture state"])
})

test("skipped sockets do not fail a broadcast and expiry still applies before exclusion", () => {
  const excluded = socket("excluded", true, "send")
  const expired = socket("expired", false)

  broadcast([])
  broadcast([excluded, expired], [excluded.id, expired.id])

  expect(excluded.sends).toEqual([])
  expect(excluded.closes).toEqual([])
  expect(expired.sends).toEqual([])
  expect(expired.closes).toEqual([[1008, "Session ended"]])
})
