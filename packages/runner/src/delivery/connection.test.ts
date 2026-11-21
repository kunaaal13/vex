import { afterEach, expect, test } from "bun:test"

import { z } from "zod"

import type { RunnerLog } from "../log"
import { type ConnectionHandlers, RunnerConnection, unparsedReason } from "./connection"

const stops: (() => void)[] = []

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

/** A hub on this computer that welcomes the runner, then sends `messages` as they are. */
function fakeHub(messages: string[]) {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, self) =>
      self.upgrade(request) ? undefined : new Response("no", { status: 400 }),
    websocket: {
      message: () => {},
      open: (socket) => {
        socket.send(JSON.stringify({ type: "welcome", resume: [], drop: [] }))

        for (const message of messages) socket.send(message)
      },
    },
  })

  stops.push(() => void server.stop(true))

  return `http://127.0.0.1:${server.port}`
}

test("a hub message that does not parse is logged by type and issue, and later ones still arrive", async () => {
  const errors: string[] = []
  const log: RunnerLog = { info: () => {}, error: (line) => errors.push(line) }
  const url = fakeHub([
    "not json",
    JSON.stringify({ type: "turn.cancel", secret: "x" }),
    JSON.stringify({ type: "turn.ack", turnId: "t1", seq: 2 }),
  ])
  const { promise: received, resolve } = Promise.withResolvers<string>()
  const handlers: ConnectionHandlers = {
    hello: () => ({
      type: "hello",
      name: "test",
      engines: [],
      version: "0",
      protocol: 3,
      capabilities: [],
      turns: [],
    }),
    welcome: () => {},
    message: (message) => resolve(message.type),
    removed: () => {},
  }
  const connection = new RunnerConnection(
    { url, userId: "u", runnerId: "r", secret: "s", name: "test" },
    handlers,
    log,
  )

  stops.push(() => connection.stop())
  connection.start()

  expect(await received).toBe("turn.ack")
  expect(errors).toEqual([
    "Ignored a message from Vex that is not JSON",
    "Ignored a message from Vex: turn.cancel (turnId: Invalid input: expected string, received undefined)",
  ])
})

test("unparsedReason names the message type and the first issue, never values", () => {
  const error = z.object({ token: z.number() }).safeParse({ token: "secret-value" }).error

  if (!error) throw new Error("expected an error")

  const reason = unparsedReason({ type: "x", token: "secret-value" }, error)

  expect(reason).toStartWith("x (token: ")
  expect(reason).not.toContain("secret-value")
})
