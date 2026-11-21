import { expect, jest, test } from "bun:test"

import { FromRunner, RunnerTurn, type ToRunner } from "@vex/core/protocol/runner"
import type { AcpBridge } from "@vex/engines/acp-client"

import { RunnerTurns, TURN_SILENCE_MS } from "./turns"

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

/** Lets queued promise callbacks (the hub's delivery chain) run. */
async function flush() {
  for (let tick = 0; tick < 10; tick++) await Promise.resolve()
}

function setup(
  resumable = true,
  leased = false,
  event: AcpBridge["event"] = () => {},
  beforeSend: (message: ToRunner) => void = () => {},
  permission: AcpBridge["permission"] = () => Promise.resolve(true),
) {
  const sent: ToRunner[] = []
  const asks: Parameters<AcpBridge["permission"]>[0][] = []
  const deliveries: boolean[] = []

  const turns = new RunnerTurns(
    { rows: () => [], outdated: () => false, capable: () => resumable },
    () => true,
    (_runnerId, message) => {
      beforeSend(message)
      sent.push(message)
    },
  )

  const bridge: AcpBridge = {
    event,
    permission: (ask) => {
      asks.push(ask)

      return permission(ask)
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

  function text(seq: number, delta: string) {
    turns.handle("runner", { type: "turn.event", turnId, seq, event: { type: "text", delta } })
  }

  return { turns, sent, asks, result, turnId, hello, done, text, deliveries }
}

test("the turn settles and acknowledges only after earlier events reach the bot", async () => {
  const delivered: string[] = []
  const pending: (() => void)[] = []

  const run = setup(true, false, (event) => {
    return new Promise<void>((resolve) => {
      pending.push(() => {
        if (event.type === "text") delivered.push(event.delta)

        resolve()
      })
    })
  })

  let settled = false

  void run.result.then(() => (settled = true))
  run.text(1, "a")
  run.text(2, "b")
  run.done(3)
  await flush()
  expect(settled).toBe(false)
  expect(run.sent.some((message) => message.type === "turn.ack")).toBe(false)

  // One delivery at a time: the second event waits for the first.
  expect(pending).toHaveLength(1)
  pending.shift()?.()
  await flush()
  expect(settled).toBe(false)
  pending.shift()?.()
  await flush()
  expect(delivered).toEqual(["a", "b"])
  expect(settled).toBe(true)
  expect(run.sent.at(-1)).toEqual({ type: "turn.ack", turnId: run.turnId, seq: 3 })
})

test("acknowledgements never pass what the bot has received", async () => {
  const pending: (() => void)[] = []

  const run = setup(true, false, () => new Promise<void>((resolve) => pending.push(resolve)))

  for (let seq = 1; seq <= 32; seq++) run.text(seq, "x")

  await flush()
  expect(run.sent.some((message) => message.type === "turn.ack")).toBe(false)

  while (pending.length > 0) {
    pending.shift()?.()
    await flush()
  }

  expect(run.sent.at(-1)).toEqual({ type: "turn.ack", turnId: run.turnId, seq: 32 })
})

test("an event the bot never got fails the turn without acknowledging it", async () => {
  const run = setup(true, false, () => Promise.reject(new Error("bot restarted")))

  run.text(1, "lost")
  run.done(2)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain(
    "could not reach the bot",
  )
  await flush()
  expect(run.sent.some((message) => message.type === "turn.ack")).toBe(false)
  expect(run.sent.at(-1)).toEqual({ type: "turn.cancel", turnId: run.turnId })
})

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
  await flush()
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
  await flush()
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

test("a disconnected steer reports failure promptly and a later steer can succeed", async () => {
  let disconnected = true
  const run = setup(
    true,
    false,
    () => {},
    (message) => {
      if (message.type === "turn.steer" && disconnected) {
        throw new Error("The runner disconnected")
      }
    },
  )
  const outcome = await run.turns.steerTurn("stop", "first").catch(() => "rejected")

  expect(outcome).toBe("failed")
  disconnected = false

  const retry = run.turns.steerTurn("stop", "again")
  const request = run.sent.at(-1)

  if (request?.type !== "turn.steer") throw new Error("Expected a steer")

  run.turns.handle("runner", {
    type: "turn.steered",
    steerId: request.steerId,
    outcome: "injected",
  })
  expect(await retry).toBe("injected")
  run.done(1)
  await run.result
})

test("an undelivered stop is not lost when the runner reconnects", async () => {
  let disconnected = true
  const run = setup(
    true,
    false,
    () => {},
    (message) => {
      if (message.type === "turn.cancel" && disconnected) {
        throw new Error("The runner disconnected")
      }
    },
  )

  expect(() => run.turns.stopTurn("stop")).not.toThrow()
  disconnected = false
  run.hello(true)
  expect(run.sent.at(-1)).toEqual({ type: "turn.cancel", turnId: run.turnId })
  run.hello(false)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain("was stopped")
})

function askMessage(turnId: string, seq: number) {
  return FromRunner.parse({
    type: "permission.ask",
    turnId,
    seq,
    askId: `ask-${seq}`,
    ask: { callId: "call", title: "Write file", kind: "edit", input: {} },
  })
}

test("an open approval card stops the silence clock until it is answered", async () => {
  jest.useFakeTimers()

  try {
    const answer = Promise.withResolvers<boolean>()
    const run = setup(
      true,
      false,
      () => {},
      undefined,
      () => answer.promise,
    )
    let failure = ""

    void run.result.catch((cause: Error) => (failure = cause.message))
    run.turns.handle("runner", askMessage(run.turnId, 1))
    await flush()
    jest.advanceTimersByTime(TURN_SILENCE_MS * 3)
    await flush()
    expect(failure).toBe("")

    answer.resolve(true)
    await flush()
    expect(run.sent.at(-1)).toEqual({ type: "permission.result", askId: "ask-1", allow: true })

    // Answered: the runner is expected to speak again, so the clock runs once more.
    jest.advanceTimersByTime(TURN_SILENCE_MS + 1)
    await flush()
    expect(failure).toBe("The runner stopped answering")
  } finally {
    jest.useRealTimers()
  }
})

test("a leased turn the hub gave up on frees its machine when the runner ends it", async () => {
  const run = setup(true, true)

  run.done(2)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain(
    "lost part of this turn",
  )
  // The runner may still be working, so the claim is kept.
  expect(run.deliveries).toEqual([false])

  run.done(2)
  expect(run.deliveries).toEqual([false, true])
})

test("a leased turn the hub gave up on frees its machine once a hello shows it gone", async () => {
  const run = setup(true, true)

  run.text(1, "a")
  run.turns.unreadable("runner", run.turnId)
  expect(await run.result.catch((cause: Error) => cause.message)).toContain("does not understand")
  expect(run.deliveries).toEqual([false])

  run.hello(true)
  expect(run.deliveries).toEqual([false])
  run.hello(false)
  expect(run.deliveries).toEqual([false, true])
})

test("an unreadable message from another runner does not end the turn", async () => {
  const run = setup()
  let failure = ""

  void run.result.catch((cause: Error) => (failure = cause.message))
  run.turns.unreadable("other-runner", run.turnId)
  await flush()
  expect(failure).toBe("")
  run.done(1)
  expect(await run.result).toMatchObject({ resumeCursor: "cursor" })
})
