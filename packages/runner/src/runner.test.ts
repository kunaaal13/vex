import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  FromRunner,
  RUNNER_ACCOUNT_DISABLED_CLOSE,
  RunnerTurn,
  type ToRunner,
} from "@vex/core/protocol/runner"

import type { AdapterLauncher } from "./processes/adapter"
import { type RunnerHandle, startRunner } from "./runner"

/** A loopback RunnerHub: welcomes the runner, then records everything it sends. */
interface FakeHub {
  url: string
  /** Resolves once the runner has been welcomed. */
  ready: Promise<unknown>
  send: (message: ToRunner) => void
  /** Resolves with the first message the runner sends that `match` accepts. */
  next: (match: (message: FromRunner) => boolean) => Promise<FromRunner>
  /** Closes the runner's socket with `code`, as the hub does on disablement. */
  closeSocket: (code: number) => void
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
    closeSocket: (code) => socket?.close(code, "closed by the test"),
    close: () => void server.stop(true),
  }
}

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

/** A runner (with no adapters installed, unless `launch` starts one), connected to a fresh fake hub. */
async function connectedRunner(
  launch: AdapterLauncher = () => null,
): Promise<{ hub: FakeHub; runner: RunnerHandle; root: string }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vex-runner-lease-")))
  const hub = fakeHub()
  const runner = startRunner({
    config: { url: hub.url, userId: "user", runnerId: "runner", secret: "test", name: "test" },
    root,
    version: "test",
    launch,
    log: { info: () => {}, error: () => {} },
  })

  cleanups.push(
    () => rmSync(root, { recursive: true, force: true }),
    () => hub.close(),
    () => runner.stop(),
  )
  await hub.ready

  return { hub, runner, root }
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

/** A turn message for the bot folder `bot`. */
const plainTurn = (): RunnerTurn =>
  RunnerTurn.parse({
    engineId: "codex",
    folder: "bot",
    model: "default",
    text: "hi",
    persona: "",
    transcript: "",
    resumeCursor: null,
    mcpServers: [],
  })

test("a turn of a disabled account is ended gently: its adapter's stdin closes before any signal", async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "vex-runner-adapter-")))
  const record = join(scratch, "ended")
  const script = join(scratch, "adapter.cjs")

  cleanups.push(() => rmSync(scratch, { recursive: true, force: true }))
  // A fake adapter: installs its handlers, then signals readiness. Rename the completed
  // marker so the parent cannot read an empty file between open and write.
  writeFileSync(
    script,
    `const fs = require("fs")
const record = ${JSON.stringify(record)}
function finish(how) {
  fs.writeFileSync(record + ".tmp", how)
  fs.renameSync(record + ".tmp", record)
  process.exit(0)
}
process.on("SIGTERM", () => finish("sigterm"))
process.stdin.on("end", () => finish("stdin"))
process.stdin.resume()
fs.writeFileSync(${JSON.stringify(join(scratch, "started"))}, "")
`,
  )

  const { hub } = await connectedRunner(() => ({
    command: process.execPath,
    args: [script],
    env: {},
  }))

  hub.send({ type: "turn.start", turnId: "t1", turn: plainTurn() })

  while (!existsSync(join(scratch, "started"))) await Bun.sleep(20)

  hub.closeSocket(RUNNER_ACCOUNT_DISABLED_CLOSE)

  while (!existsSync(record)) await Bun.sleep(20)

  expect(readFileSync(record, "utf8")).toBe("stdin")
})

test("a turn for a folder that is not one plain name never starts", async () => {
  const { hub } = await connectedRunner()
  const turn = { ...plainTurn(), folder: "../outside" }

  // Sent raw: the runner's own schema refuses it before anything runs.
  hub.send({ type: "turn.start", turnId: "t2", turn })
  hub.send(restore("r9"))

  const restored = await hub.next((message) => message.type === "files.restored")

  expect(restored).toMatchObject({ requestId: "r9" })
  expect(
    await Promise.race([
      hub.next((message) => message.type === "turn.failed").then(() => "failed"),
      Bun.sleep(200).then(() => "ignored"),
    ]),
  ).toBe("ignored")
})
