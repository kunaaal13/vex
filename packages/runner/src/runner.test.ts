import { afterEach, expect, test } from "bun:test"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { FromRunner, RunnerTurn, type ToRunner } from "@vex/core/protocol/runner"

import { type RunnerHandle, startRunner } from "./runner"

/** A loopback RunnerHub: welcomes the runner, then records everything it sends. */
interface FakeHub {
  url: string
  /** Resolves once the runner has been welcomed. */
  ready: Promise<unknown>
  send: (message: ToRunner) => void
  /** Resolves with the first message the runner sends that `match` accepts. */
  next: (match: (message: FromRunner) => boolean) => Promise<FromRunner>
  close: () => void
}

/** A test waiting for a message the runner has not sent yet. */
interface Waiter {
  match: (message: FromRunner) => boolean
  resolve: (message: FromRunner) => void
}

function fakeHub(): FakeHub {
  const ready = Promise.withResolvers()
  const received: FromRunner[] = []
  const waiting: Waiter[] = []
  let socket: Bun.ServerWebSocket | null = null

  const server = Bun.serve({
    port: 0,
    fetch(request, self) {
      return self.upgrade(request) ? undefined : new Response("no", { status: 400 })
    },
    websocket: {
      open(ws) {
        socket = ws
      },
      message(ws, raw) {
        const message = FromRunner.parse(JSON.parse(String(raw)))

        if (message.type === "hello") {
          ws.send(JSON.stringify({ type: "welcome", resume: [], drop: [] }))
          ready.resolve()

          return
        }

        received.push(message)

        for (const [index, waiter] of waiting.entries()) {
          if (!waiter.match(message)) continue

          waiting.splice(index, 1)
          waiter.resolve(message)

          break
        }
      },
    },
  })

  return {
    url: server.url.origin,
    ready: ready.promise,
    send: (message) => socket?.send(JSON.stringify(message)),
    next: (match) => {
      const seen = received.find(match)

      if (seen) return Promise.resolve(seen)

      const answer = Promise.withResolvers<FromRunner>()

      waiting.push({ match, resolve: answer.resolve })

      return answer.promise
    },
    close: () => void server.stop(true),
  }
}

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

/** A runner with no adapters installed, connected to a fresh fake hub. */
async function connectedRunner(): Promise<{ hub: FakeHub; runner: RunnerHandle }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vex-runner-lease-")))
  const hub = fakeHub()
  const runner = startRunner({
    config: { url: hub.url, userId: "user", runnerId: "runner", secret: "test", name: "test" },
    root,
    version: "test",
    launch: () => null,
    log: { info: () => {}, error: () => {} },
  })

  cleanups.push(
    () => rmSync(root, { recursive: true, force: true }),
    () => hub.close(),
    () => runner.stop(),
  )
  await hub.ready

  return { hub, runner }
}

const restore = (requestId: string): ToRunner => ({
  type: "files.restore",
  requestId,
  folder: "bot",
  ref: "refs/kriya/turns/chat/1",
})

test("a turn is not admitted into a folder a restore is still changing", async () => {
  const { hub } = await connectedRunner()
  const turn = RunnerTurn.parse({
    engineId: "codex",
    folder: "bot",
    model: "default",
    text: "hi",
    persona: "",
    transcript: "",
    resumeCursor: null,
    mcpServers: [],
  })

  // Both arrive before the restore's first git command can finish.
  hub.send(restore("r1"))
  hub.send({ type: "turn.start", turnId: "t1", turn })

  const failed = await hub.next((message) => message.type === "turn.failed")

  expect(failed).toMatchObject({
    type: "turn.failed",
    error: "Files in this folder are being changed. Try again in a moment.",
  })
})

test("a second restore of the same folder is refused while the first runs", async () => {
  const { hub } = await connectedRunner()

  hub.send(restore("r1"))
  hub.send(restore("r2"))

  const second = await hub.next(
    (message) => message.type === "files.restored" && message.requestId === "r2",
  )

  expect(second).toMatchObject({
    error: "Another change to this folder is still running. Try again in a moment.",
  })
})
