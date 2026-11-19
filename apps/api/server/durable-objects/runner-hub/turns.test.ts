import { expect, test } from "bun:test"

import { FromRunner, RunnerTurn, type ToRunner } from "@vex/core/protocol/runner"
import type { AcpBridge } from "@vex/engines/acp-client"

import { RunnerTurns } from "./turns"

const turn = RunnerTurn.parse({
  engineId: "codex",
  folder: "bot",
  model: "default",
  text: "hello",
  persona: "",
  transcript: "",
  resumeCursor: null,
  mcpServers: [],
  deliveryId: "stable-delivery",
})

function setup(resumable = true, leased = false) {
  const sent: ToRunner[] = []
  const asks: Parameters<AcpBridge["permission"]>[0][] = []
  const deliveries: boolean[] = []

  const turns = new RunnerTurns(
    { rows: () => [], outdated: () => false, capable: () => resumable },
    () => true,
    (_runnerId, message) => sent.push(message),
  )

  const bridge: AcpBridge = {
    event: () => {},
    permission: (ask) => {
      asks.push(ask)

      return Promise.resolve(true)
    },
  }

  const result = turns.runTurn(
    "runner",
    turn,
    bridge,
    "stop",
    leased
      ? { expiresAt: Date.now() + 60_000, deliveryChanged: (settled) => deliveries.push(settled) }
      : undefined,
  )
  const start = sent[0]

  if (start?.type !== "turn.start") throw new Error("Turn was not dispatched")

  const turnId = start.turnId

  function hello(held: boolean) {
    const message = FromRunner.parse({
      type: "hello",
      name: "runner",
      version: "test",
      protocol: 3,
      engines: ["codex"],
      capabilities: leased ? ["resume", "turn-deadline", "turn-cleanup"] : ["resume"],
      turns: held ? [{ turnId, seq: 1, asks: ["ask"] }] : [],
    })

    if (message.type !== "hello") throw new Error("Expected hello")

    turns.hello("runner", message)
  }

  function done(seq: number) {
    turns.handle("runner", {
      type: "turn.done",
      turnId,
      seq,
      result: { resumeCursor: "cursor", stopReason: "end_turn", resumed: false, models: [] },
    })
  }

  return { turns, sent, asks, result, turnId, hello, done, deliveries }
}

test("reconnect resends an unreceived turn with its original delivery identity", async () => {
  const run = setup()

  run.turns.disconnected("runner")
  run.hello(false)
  expect(run.sent).toEqual([
    { type: "turn.start", turnId: run.turnId, turn },
    { type: "welcome", resume: [], drop: [] },
    { type: "turn.start", turnId: run.turnId, turn },
  ])
  run.done(1)
  expect(await run.result).toMatchObject({ resumeCursor: "cursor" })
  expect(await run.turns.steerTurn("stop", "later")).toBe("idle")
})

test("reconnect replays one permission answer only while the turn is active", async () => {
  const run = setup()

  const ask = FromRunner.parse({
    type: "permission.ask",
    turnId: run.turnId,
    seq: 1,
    askId: "ask",
    ask: { callId: "call", title: "Read file", kind: "read", input: {} },
  })

  run.turns.handle("runner", ask)
  run.turns.handle("runner", ask)
  await Promise.resolve()
  await Promise.resolve()
  expect(run.asks).toHaveLength(1)
  expect(run.asks[0]).toMatchObject({ diffs: [], parentCallId: null })
  run.turns.disconnected("runner")
  run.sent.length = 0
  run.hello(true)
  expect(run.sent).toEqual([
    { type: "welcome", resume: [{ turnId: run.turnId, seq: 1 }], drop: [] },
    { type: "permission.result", askId: "ask", allow: true },
  ])
  run.turns.stopTurn("stop")
  run.turns.disconnected("runner")
  run.sent.length = 0
  run.hello(true)
  expect(run.sent).toEqual([
    { type: "welcome", resume: [{ turnId: run.turnId, seq: 1 }], drop: [] },
    { type: "turn.cancel", turnId: run.turnId },
  ])
  run.done(2)
  await run.result
  expect(run.sent.at(-1)).toEqual({ type: "turn.ack", turnId: run.turnId, seq: 2 })
})

test("a sequence gap cancels and rejects the turn, then terminal replay is acknowledged", async () => {
  const run = setup()

  run.done(2)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain(
    "lost part of this turn",
  )
  expect(run.sent.at(-1)).toEqual({ type: "turn.cancel", turnId: run.turnId })
  run.done(2)
  expect(run.sent.at(-1)).toEqual({ type: "turn.ack", turnId: run.turnId, seq: 2 })
  expect(await run.turns.steerTurn("stop", "later")).toBe("idle")
})

test("a non-resumable disconnect rejects and releases its stop key", async () => {
  const run = setup(false)

  run.turns.disconnected("runner")
  expect(await run.result.catch((cause: Error) => cause.message)).toContain(
    "disconnected during the turn",
  )
  expect(await run.turns.steerTurn("stop", "later")).toBe("idle")
})

test("a restarted runner cannot silently redeliver a turn with received events", async () => {
  const run = setup(true, true)

  run.turns.handle(
    "runner",
    FromRunner.parse({
      type: "permission.ask",
      turnId: run.turnId,
      seq: 1,
      askId: "ask",
      ask: { callId: "call", title: "Read file", kind: "read", input: {} },
    }),
  )
  await Promise.resolve()
  await Promise.resolve()
  run.hello(false)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain(
    "restarted during the turn",
  )
  expect(run.sent.filter((message) => message.type === "turn.start")).toHaveLength(1)

  // The job went with the runner, so the machine's claim does not have to wait out the lease.
  expect(run.deliveries.at(-1)).toBe(true)
})

test("a turn stopped before the runner held it releases its claim with the rejection", async () => {
  const run = setup(true, true)

  run.turns.stopTurn("stop")
  run.hello(false)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain("was stopped")
  expect(run.deliveries.at(-1)).toBe(true)
})
