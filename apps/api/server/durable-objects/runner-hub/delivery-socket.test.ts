import { expect, setDefaultTimeout, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { FromRunner, RunnerTurn, type ToRunner } from "@vex/core/protocol/runner"

import { RunnerTurns } from "./turns"

/** How long a spawned runner may take to start and connect on a machine shared with other work. */
const RUNNER_CONNECT_BUDGET_MS = 60_000

setDefaultTimeout(RUNNER_CONNECT_BUDGET_MS + 30_000)

test("lost confirmation of an executed prompt replays the retained result without a second start", async () => {
  const root = await mkdtemp(join(tmpdir(), "runner-delivery-"))
  const ready = Promise.withResolvers<void>()
  const sent: ToRunner[] = []
  const terminal: FromRunner[] = []
  let sockets = 0
  let send: ((message: ToRunner) => void) | null = null
  let resume = false
  const hub = new RunnerTurns(
    {
      rows: () => [],
      outdated: () => false,
      capable: (_id, capability) => capability === "resume" && resume,
    },
    () => send !== null,
    (_id, message) => {
      if (!send) throw new Error("Sending on disconnected runner socket")

      sent.push(message)
      send(message)
    },
  )
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, listener) {
      return listener.upgrade(request) ? undefined : new Response(null, { status: 400 })
    },
    websocket: {
      open(socket) {
        sockets += 1
        send = (message) => {
          socket.send(JSON.stringify(message))
        }
      },
      message(socket, frame) {
        const message = FromRunner.parse(JSON.parse(frame.toString()))

        if (message.type === "hello") {
          resume = message.capabilities.includes("resume")
          hub.hello("runner", message)
          ready.resolve()

          return
        }

        if (sockets === 1) {
          // Lose *all* first-socket responses before RunnerTurns sees any sequence. The
          // terminal frame is our barrier: the executor has already recorded its prompt.
          if (message.type === "turn.done") {
            terminal.push(message)
            socket.terminate()
          } else if (message.type === "turn.failed") hub.handle("runner", message)

          return
        }

        if (message.type === "turn.done") terminal.push(message)

        hub.handle("runner", message)
      },
      close() {
        send = null
        hub.disconnected("runner")
      },
    },
  })
  const fixture = new URL(
    "../../../../../packages/runner/scripts/fixtures/recording-runner.ts",
    import.meta.url,
  ).pathname
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "--no-install", fixture, server.url.origin, root],
    {
      cwd: root,
      env: { HOME: root, PATH: process.env.PATH ?? "" },
      stdin: "pipe",
      stdout: "ignore",
      stderr: "inherit",
    },
  )
  const deadline = Promise.withResolvers<never>()
  const timer = setTimeout(
    () => deadline.reject(new Error("Runner did not reconcile over loopback")),
    RUNNER_CONNECT_BUDGET_MS,
  )

  try {
    await Promise.race([ready.promise, deadline.promise])
    const turn = RunnerTurn.parse({
      engineId: "codex",
      folder: "bot",
      model: "default",
      text: "record",
      persona: "",
      transcript: "",
      resumeCursor: null,
      mcpServers: [],
      deliveryId: "socket-delivery",
    })
    const result = await Promise.race([
      hub.runTurn(
        "runner",
        turn,
        { event: () => {}, permission: () => Promise.resolve(false) },
        "stop",
      ),
      deadline.promise,
    ])

    expect(result.resumeCursor).toBe("recording-session")
    expect(sockets).toBe(2)
    expect(terminal).toHaveLength(2)
    expect(terminal[1]).toEqual(terminal[0])
    const starts = sent.filter((message) => message.type === "turn.start")

    expect(starts).toHaveLength(1)
    const [start] = starts

    if (!start) throw new Error("Missing dispatched turn")

    expect(sent).toContainEqual({
      type: "welcome",
      resume: [{ turnId: start.turnId, seq: 0 }],
      drop: [],
    })
    expect(await readFile(join(root, "bot/prompts.log"), "utf8")).toBe("session/prompt\n")
  } finally {
    clearTimeout(timer)
    await child.stdin.end()
    await child.exited
    await server.stop(true)
    await rm(root, { recursive: true, force: true })
  }
})
