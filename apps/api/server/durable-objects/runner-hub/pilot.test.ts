import { expect, test } from "bun:test"

import { RunnerTurn } from "@vex/core/protocol/runner"
import type { AcpBridge, AcpTurnResult } from "@vex/engines/acp-client"

import { LEASE_MS, type PilotMachine } from "./instabox"
import { type PilotDeps, PilotTurns } from "./pilot"
import { PilotReservation, RESERVATION_GRACE_MS } from "./reservation"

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

const bridge: AcpBridge = { event: () => {}, permission: () => Promise.resolve(true) }

const done: AcpTurnResult = {
  resumeCursor: "cursor",
  stopReason: "end_turn",
  resumed: false,
  models: [],
}

/** A Durable Object's storage, in memory: enough of it for one claim at a time. */
function memoryStorage() {
  const data = new Map<string, unknown>()
  const read = (key: string) => Promise.resolve(data.get(key))

  const txn = {
    get: read,
    put: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value))
    },
    delete: async (key: string) => data.delete(key),
  }

  // Durable Object storage runs transactions one after another, never interleaved.
  let queued: Promise<unknown> = Promise.resolve()

  const transaction = <T>(body: (t: typeof txn) => Promise<T>): Promise<T> => {
    const run = queued.then(() => body(txn))

    queued = run.then(
      () => undefined,
      () => undefined,
    )

    return run
  }

  return {
    data,
    storage: {
      get: read,
      put: txn.put,
      delete: txn.delete,
      transaction,
      // SAFETY: the fake implements the four members PilotDeps.storage names, in Map form.
    } as unknown as PilotDeps["storage"],
  }
}

function fakeMachine(): PilotMachine {
  return {
    runnerId: "runner-1",
    checkLimits: () => Promise.resolve(),
    wake: () => Promise.resolve(0),
    release: () => Promise.resolve(),
  }
}

function harness(
  options: {
    ready?: boolean
    run?: PilotDeps["run"]
    patienceMs?: number
    limits?: (signal: AbortSignal) => Promise<void>
  } = {},
) {
  const { data, storage } = memoryStorage()
  const calls = { checks: 0, wakes: 0, releases: [] as string[], runs: 0, undelivered: 0 }
  let now = 1_000_000
  let ready = options.ready ?? true

  const pilot: PilotMachine = {
    runnerId: "runner-1",
    checkLimits: async (signal) => {
      calls.checks += 1
      await options.limits?.(signal)
    },
    wake: async () => {
      calls.wakes += 1

      return now + LEASE_MS
    },
    release: async (leaseId) => {
      calls.releases.push(leaseId)
    },
  }

  const run: PilotDeps["run"] =
    options.run ??
    (async (_runnerId, _turn, _bridge, _stopKey, lease) => {
      calls.runs += 1
      lease.deliveryChanged(false)
      lease.deliveryChanged(true)

      return done
    })

  const pilotTurns = new PilotTurns(pilot, {
    storage,
    run,
    disabled: () => Promise.resolve(false),
    paired: () => true,
    capable: () => true,
    ready: () => ready,
    wait: (ms, signal) =>
      new Promise((resolve, reject) => {
        setTimeout(resolve, Math.min(ms, 5))
        signal.addEventListener("abort", () => reject(signal.reason))
      }),
    now: () => now,
    patienceMs: options.patienceMs ?? 20,
  })

  return {
    data,
    calls,
    turns: {
      run: async (input: RunnerTurn, events: AcpBridge, stopKey: string) => {
        const result = await pilotTurns.run(input, events, stopKey)

        if ("kind" in result) {
          calls.undelivered += 1

          throw new Error(result.message)
        }

        return result
      },
      stop: (stopKey: string) => pilotTurns.stop(stopKey),
      cancel: () => pilotTurns.cancel(),
      forget: () => pilotTurns.forget(),
      idle: () => pilotTurns.idle(),
    },
    advance: (ms: number) => {
      now += ms
    },
    setReady: (value: boolean) => {
      ready = value
    },
  }
}

/** Starts a turn the way a Durable Object does, and lets a second attempt race it mid-claim. */
async function racedTurn(options: { ready?: boolean } = {}) {
  const run = harness({ ...options, patienceMs: 120 })
  const first = run.turns.run(turn, bridge, "stop-first")

  await Bun.sleep(10)

  const lost = await run.turns
    .run(turn, bridge, "stop-second")
    .catch((cause: Error) => cause.message)

  expect(lost).toContain("still finishing its last turn")

  return { run, first }
}

test("a turn that never reported back does not block the machine past its lease", async () => {
  const run = harness({
    run: (_runnerId, _turn, _bridge, _stopKey, lease) => {
      lease.deliveryChanged(false)

      return Promise.reject(new Error("The InstaBox task lease expired during the turn."))
    },
  })

  expect(await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message)).toBe(
    "The InstaBox task lease expired during the turn.",
  )
  expect(run.calls.releases).toHaveLength(1)

  // The delivery was ambiguous, so the machine is still claimed: a second turn must not join it.
  expect(
    await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message),
  ).toContain("still finishing its last turn")
  expect(run.calls.wakes).toBe(1)

  // Once the claim expires on its own, the next turn takes the machine over: no support needed.
  run.advance(20 + LEASE_MS + RESERVATION_GRACE_MS)

  expect(await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message)).toBe(
    "The InstaBox task lease expired during the turn.",
  )
  expect(run.calls.wakes).toBe(2)
})

test("a turn refused because the machine is busy costs the owner nothing", async () => {
  const run = harness()

  run.data.set("instabox-turn:runner-1", { leaseId: "earlier-hub", expiresAt: 1_000_000 + 10_000 })

  expect(
    await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message),
  ).toContain("still finishing its last turn")

  // The message asks the person to send the turn again, so the one it was counted as goes back.
  expect(run.calls.undelivered).toBe(1)
  expect(run.calls.wakes).toBe(0)
})

test("a turn that reached the machine is never refunded, even when it fails there", async () => {
  const run = harness({
    run: (_runnerId, _turn, _bridge, _stopKey, lease) => {
      lease.deliveryChanged(false)

      return Promise.reject(new Error("The InstaBox task lease expired during the turn."))
    },
  })

  await run.turns.run(turn, bridge, "stop").catch(() => undefined)

  expect(run.calls.undelivered).toBe(0)
})

test("a machine that never came back gives the turn back, since nothing ran on it", async () => {
  const run = harness({ ready: false })

  await run.turns.run(turn, bridge, "stop").catch(() => undefined)

  expect(run.calls.undelivered).toBe(1)
})

test("a turn the runner confirmed frees the machine for the next one at once", async () => {
  const run = harness()

  await run.turns.run(turn, bridge, "first")
  await run.turns.run(turn, bridge, "second")

  expect(run.calls.wakes).toBe(2)
  expect(run.data.size).toBe(0)
})

test("a claim left by an earlier hub instance is honoured until it expires", async () => {
  const run = harness()
  const held = { leaseId: "earlier-hub", expiresAt: 1_000_000 + 10_000 }

  run.data.set("instabox-turn:runner-1", held)

  expect(
    await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message),
  ).toContain("still finishing its last turn")
  expect(run.calls.wakes).toBe(0)

  run.advance(10_001)
  await run.turns.run(turn, bridge, "stop")
  expect(run.calls.wakes).toBe(1)
})

test("removing the runner drops the claim, so pairing it again starts clean", async () => {
  const run = harness()

  run.data.set("instabox-turn:runner-1", { leaseId: "earlier-hub", expiresAt: 1_000_000 + 10_000 })
  expect(
    await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message),
  ).toContain("still finishing its last turn")

  await run.turns.forget()
  await run.turns.run(turn, bridge, "stop")

  expect(run.calls.wakes).toBe(1)
})

test("a machine that never comes back says what to do and leaves nothing held", async () => {
  const run = harness({ ready: false })

  expect(await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message)).toBe(
    "The InstaBox computer did not come back in time. Start it from InstaBox, then send this again.",
  )
  expect(run.calls.releases).toHaveLength(1)
  expect(run.data.size).toBe(0)
})

test("a stop while the machine is starting ends the turn and its claim", async () => {
  const run = harness({ ready: false })
  const started = run.turns.run(turn, bridge, "stop")

  run.turns.stop("stop")

  expect(await started.catch((cause: Error) => cause.message)).toBe(
    "The InstaBox turn was stopped before the runner was ready.",
  )
  expect(run.data.size).toBe(0)
})

test("a stop reaches the starting turn after a second attempt has lost the claim", async () => {
  const { run, first } = await racedTurn({ ready: false })

  run.turns.stop("stop-first")

  expect(await first.catch((cause: Error) => cause.message)).toBe(
    "The InstaBox turn was stopped before the runner was ready.",
  )
  expect(run.data.size).toBe(0)
})

test("a cancel reaches the starting turn after a second attempt has lost the claim", async () => {
  const { run, first } = await racedTurn({ ready: false })

  run.turns.cancel()

  expect(await first.catch((cause: Error) => cause.message)).toBe(
    "The InstaBox turn was stopped before the runner was ready.",
  )
  expect(run.data.size).toBe(0)
})

test("a starting turn that was stopped never dispatches", async () => {
  const { run, first } = await racedTurn({ ready: false })

  run.turns.stop("stop-first")
  run.setReady(true)

  expect(await first.catch((cause: Error) => cause.message)).toBe(
    "The InstaBox turn was stopped before the runner was ready.",
  )
  expect(run.calls.runs).toBe(0)
})

test("a machine that was never asked to start is not told to start itself", async () => {
  const run = harness({
    limits: (signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason))
      }),
  })

  expect(await run.turns.run(turn, bridge, "stop").catch((cause: Error) => cause.message)).toBe(
    "InstaBox did not answer in time. Try again.",
  )
  expect(run.calls.wakes).toBe(0)
})

test("an unpaired runner is refused before anything is woken", async () => {
  const unpaired = new PilotTurns(fakeMachine(), {
    storage: memoryStorage().storage,
    run: async () => done,
    disabled: () => Promise.resolve(false),
    paired: () => false,
    capable: () => true,
    ready: () => true,
    wait: async () => {},
    now: () => 0,
  })

  expect(await unpaired.run(turn, bridge, "stop")).toEqual({
    kind: "undelivered-pilot",
    message: "Pair this InstaBox computer before using it.",
  })
})

test("a claim lasts the lease it was made for and the grace after it", async () => {
  const { data, storage } = memoryStorage()
  const reservation = new PilotReservation(storage, "runner-1")
  const start = 1_000_000

  expect(await reservation.claim("lease-1", start + LEASE_MS, start)).toBe(true)
  expect(await reservation.claim("lease-2", start + LEASE_MS * 2, start + 1)).toBe(false)

  await reservation.extend("lease-1", start + LEASE_MS * 3)
  expect(await reservation.claim("lease-2", start + LEASE_MS * 4, start + LEASE_MS * 2)).toBe(false)

  // Another turn's release cannot clear a claim it does not hold.
  await reservation.release("lease-2")
  expect(data.size).toBe(1)

  await reservation.release("lease-1")
  expect(await reservation.claim("lease-2", start + LEASE_MS * 4, start + LEASE_MS * 2)).toBe(true)
})

test("two turns claiming at once cannot both win", async () => {
  const { storage } = memoryStorage()
  const reservation = new PilotReservation(storage, "runner-1")
  const start = 1_000_000

  const won = await Promise.all([
    reservation.claim("lease-1", start + LEASE_MS, start),
    reservation.claim("lease-2", start + LEASE_MS, start),
  ])

  expect(won.filter(Boolean)).toHaveLength(1)
})

test("a turn that lost the machine cannot extend its claim back over the new one", async () => {
  const { data, storage } = memoryStorage()
  const reservation = new PilotReservation(storage, "runner-1")
  const start = 1_000_000

  await reservation.claim("lease-1", start + 10, start)

  // The first claim expires, the next turn takes the machine, and the old turn extends while
  // that takeover is still in flight.
  const takeover = reservation.claim("lease-2", start + LEASE_MS, start + 20)

  await Promise.resolve()

  const extension = reservation.extend("lease-1", start + LEASE_MS)

  expect(await takeover).toBe(true)
  await extension
  expect(data.get("instabox-turn:runner-1")).toEqual({
    leaseId: "lease-2",
    expiresAt: start + LEASE_MS,
  })
})

test("a turn the runner ends after the hub gave up frees the machine then", async () => {
  let settle: ((settled: boolean) => void) | undefined
  const run = harness({
    run: (_runnerId, _turn, _bridge, _stopKey, lease) => {
      lease.deliveryChanged(false)
      settle = lease.deliveryChanged

      return Promise.reject(new Error("The runner stopped answering"))
    },
  })

  await run.turns.run(turn, bridge, "stop").catch(() => undefined)
  expect(run.data.size).toBe(1)

  // The runner's terminal message for the ended turn arrives.
  settle?.(true)
  await Bun.sleep(1)
  expect(run.data.size).toBe(0)
})

test("a hello holding no turns drops a claim an evicted hub left behind", async () => {
  const run = harness()

  run.data.set("instabox-turn:runner-1", { leaseId: "old-hub", expiresAt: 10_000_000 })
  await run.turns.idle()
  expect(run.data.size).toBe(0)
})

test("a hello while a turn is starting leaves its claim alone", async () => {
  const run = harness({ ready: false, patienceMs: 120 })
  const starting = run.turns.run(turn, bridge, "stop").catch(() => undefined)

  await Bun.sleep(10)
  await run.turns.idle()
  expect(run.data.size).toBe(1)
  run.turns.stop("stop")
  await starting
})
