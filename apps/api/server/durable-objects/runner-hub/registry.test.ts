import { afterEach, expect, spyOn, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { readRunnerSocketBinding, replaceRunnerSockets, RunnerRegistry } from "./registry"

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function socket(fails = false, attachment: unknown = null) {
  const closes: [number, string][] = []
  const close = (code: number, reason: string) => {
    closes.push([code, reason])

    if (fails) throw new Error("Fixture close failed")
  }

  // SAFETY: this fixture uses only close, readyState and deserializeAttachment.
  return {
    closes,
    socket: {
      close,
      readyState: WebSocket.OPEN,
      deserializeAttachment: () => attachment,
    } as WebSocket,
  }
}

function fixture() {
  const { storage, close } = sqliteStorage()
  const tagged = new Map<string, WebSocket[]>()

  cleanups.push(close)

  const registry = new RunnerRegistry(
    storage,
    {
      getWebSockets: (tag) => tagged.get(tag ?? "") ?? [],
      getWebSocketAutoResponseTimestamp: () => null,
    },
    () => false,
  )

  storage.sql.exec(`INSERT INTO runners (id, name, token_hash, created_at)
    VALUES ('removed', 'Fixture A', 'dummy-hash', 0), ('other', 'Fixture B', 'dummy-hash', 0)`)

  return { registry, storage, tagged }
}

test("unpairing remains durable and closes later tagged sockets after one close fails", () => {
  const { registry, storage, tagged } = fixture()
  const broken = socket(true)
  const healthy = socket()
  const unrelated = socket()
  const warn = spyOn(console, "warn").mockImplementation(() => {})

  try {
    tagged.set("removed", [broken.socket, healthy.socket])
    tagged.set("other", [unrelated.socket])
    storage.sql.exec(
      "INSERT INTO pair_codes (code, expires_at, runner_id) VALUES ('fixture-code', 0, 'removed')",
    )
    expect(registry.isPaired("removed")).toBe(true)
    expect(registry.isPaired("missing")).toBe(false)

    registry.deleteRunner("removed")

    expect(registry.isPaired("removed")).toBe(false)
    expect(registry.isPaired("other")).toBe(true)
    expect(storage.sql.exec("SELECT code FROM pair_codes").toArray()).toEqual([])
    expect(broken.closes).toEqual([[4001, "Runner removed"]])
    expect(healthy.closes).toEqual([[4001, "Runner removed"]])
    expect(unrelated.closes).toEqual([])
    expect(warn.mock.calls).toEqual([["Could not close all removed runner sockets"]])
  } finally {
    warn.mockRestore()
  }
})

test("a failed registry delete keeps the runner, its pairing code, socket and recent CI contact", async () => {
  const { registry, storage, tagged } = fixture()
  const initial = registry.createPairCode("removed")
  const paired = await registry.pair(initial.code, "Fixture A")

  if (!paired) throw new Error("Expected fixture runner pairing")

  expect(await registry.verifyRunner("removed", paired.secret, true)).toBe(true)
  expect(registry.hasRecentCiContact("removed")).toBe(true)

  const live = socket()
  const { code } = registry.createPairCode("removed")
  const pairingExists = () =>
    storage.sql.exec("SELECT 1 FROM pair_codes WHERE code = ?", code).toArray().length === 1

  tagged.set("removed", [live.socket])
  storage.sql.exec(`CREATE TRIGGER fail_runner_delete BEFORE DELETE ON runners
    BEGIN SELECT RAISE(ABORT, 'Fixture registry delete failed'); END`)

  expect(() => registry.deleteRunner("removed")).toThrow("Fixture registry delete failed")
  expect(registry.isPaired("removed")).toBe(true)
  expect(pairingExists()).toBe(true)
  expect(registry.hasRecentCiContact("removed")).toBe(true)
  expect(live.closes).toEqual([])

  storage.sql.exec("DROP TRIGGER fail_runner_delete")
  registry.deleteRunner("removed")
  expect(registry.isPaired("removed")).toBe(false)
  expect(pairingExists()).toBe(false)
  expect(registry.hasRecentCiContact("removed")).toBe(false)
  expect(live.closes).toEqual([[4001, "Runner removed"]])
})

test("a failed fixed pairing code replacement keeps the prior valid code", () => {
  const { registry, storage } = fixture()
  const expired = registry.createPairCode().code
  const original = registry.createPairCode("removed")
  const count = () => storage.sql.exec("SELECT COUNT(*) AS count FROM pair_codes").one().count

  storage.sql.exec("UPDATE pair_codes SET expires_at = 0 WHERE code = ?", expired)
  storage.sql.exec(`CREATE TRIGGER fail_pair_code_insert BEFORE INSERT ON pair_codes
    BEGIN SELECT RAISE(ABORT, 'Fixture pair code insert failed'); END`)

  expect(() => registry.createPairCode("removed")).toThrow("Fixture pair code insert failed")
  expect(
    storage.sql
      .exec(
        "SELECT 1 FROM pair_codes WHERE code = ? AND expires_at = ? AND runner_id = 'removed'",
        original.code,
        original.expiresAt,
      )
      .toArray(),
  ).toHaveLength(1)
  expect(count()).toBe(2)

  storage.sql.exec("DROP TRIGGER fail_pair_code_insert")
  const replacement = registry.createPairCode("removed")

  expect(count()).toBe(1)
  expect(
    storage.sql
      .exec("SELECT 1 FROM pair_codes WHERE code = ? AND runner_id = 'removed'", replacement.code)
      .toArray(),
  ).toHaveLength(1)
})

test.each([
  {
    kind: "fails",
    expression: "ABORT, 'Fixture insert failed'",
    message: "Fixture insert failed",
  },
  {
    kind: "writes nothing",
    expression: "IGNORE",
    message: "Could not register the runner. Try again.",
  },
])("a pairing code stays usable when registration $kind", async ({ expression, message }) => {
  const { registry, storage } = fixture()
  const { code } = registry.createPairCode()
  const original = registry.listRunners()

  storage.sql.exec(`CREATE TRIGGER fail_runner_pair BEFORE INSERT ON runners
    BEGIN SELECT RAISE(${expression}); END`)
  const outcome = await registry
    .pair(code, "Local fixture")
    .catch((cause: unknown) => errorMessage(cause, "Unexpected pairing failure"))

  expect(typeof outcome === "string" && outcome === message).toBe(true)
  expect(registry.listRunners()).toEqual(original)

  storage.sql.exec("DROP TRIGGER fail_runner_pair")
  const retry = await registry.pair(code.toLowerCase(), "Local fixture")

  if (!retry) throw new Error("Pairing code was lost after the rejected write")

  expect(await registry.verifyRunner(retry.runnerId, retry.secret)).toBe(true)
  expect(registry.listRunners().filter(({ id }) => id !== retry.runnerId)).toEqual(original)
  expect((await registry.pair(code, "Local fixture")) === null).toBe(true)
})

test("a fixed pairing keeps registered runner metadata; an expired pairing is discarded", async () => {
  const { registry, storage } = fixture()
  const expired = registry.createPairCode().code

  storage.sql.exec("UPDATE pair_codes SET expires_at = 0 WHERE code = ?", expired)
  expect((await registry.pair(expired, "Expired fixture")) === null).toBe(true)
  expect(storage.sql.exec("SELECT 1 FROM pair_codes WHERE code = ?", expired).toArray()).toEqual([])

  const original = registry.listRunners()
  const { code } = registry.createPairCode("other")
  const paired = await registry.pair(code, "Ignore this new name")

  if (!paired) throw new Error("Expected fixed runner pairing")

  expect(paired.runnerId).toBe("other")
  expect(await registry.verifyRunner(paired.runnerId, paired.secret)).toBe(true)
  expect(registry.listRunners()).toEqual(original)
})

test("a fixed-ID re-pair fences prior sockets even if their physical close fails", async () => {
  const { registry, tagged } = fixture()
  const first = await registry.pair(registry.createPairCode("other").code, "Fixture")

  if (!first) throw new Error("Expected first pairing")

  const old = await registry.verifyPairingGeneration(first.runnerId, first.secret)

  if (!old) throw new Error("Expected the verified generation")

  const oldAttachment = { deserializeAttachment: () => ({ generation: old, helloAt: 123 }) }
  const legacyAttachment = { deserializeAttachment: () => 123 }
  const broken = socket(true)
  const healthy = socket()
  const warn = spyOn(console, "warn").mockImplementation(() => {})

  try {
    expect(readRunnerSocketBinding(oldAttachment, old)).toEqual({ generation: old, helloAt: 123 })
    expect(readRunnerSocketBinding(legacyAttachment, old)).toBeNull()

    tagged.set("other", [broken.socket, healthy.socket])
    const next = await registry.pair(registry.createPairCode("other").code, "Fixture")

    if (!next) throw new Error("Expected replacement pairing")

    const current = registry.pairingGeneration(next.runnerId)

    if (!current) throw new Error("Expected the replacement generation")

    expect(current).not.toBe(old)
    expect(readRunnerSocketBinding(oldAttachment, current)).toBeNull()
    expect(readRunnerSocketBinding(legacyAttachment, current)).toBeNull()
    expect(
      readRunnerSocketBinding(
        { deserializeAttachment: () => ({ generation: current, helloAt: null }) },
        current,
      ),
    ).toEqual({ generation: current, helloAt: null })
    expect(await registry.verifyPairingGeneration(first.runnerId, first.secret)).toBeNull()
    expect(await registry.verifyPairingGeneration(next.runnerId, next.secret)).toBe(current)
    expect(broken.closes).toEqual([[4000, "Runner re-paired"]])
    expect(healthy.closes).toEqual(broken.closes)
  } finally {
    warn.mockRestore()
  }
})

test("a legacy token update invalidates the current generation for the next upgraded hub", async () => {
  const { registry, storage } = fixture()
  const first = await registry.pair(registry.createPairCode("other").code, "Fixture")

  if (!first) throw new Error("Expected first pairing")

  const original = registry.pairingGeneration(first.runnerId)

  storage.sql.exec("UPDATE runners SET token_hash = 'legacy-fixture-hash' WHERE id = 'other'")
  expect(original).not.toBeNull()
  expect(registry.pairingGeneration(first.runnerId)).not.toBe(original)
  expect(await registry.verifyPairingGeneration(first.runnerId, first.secret)).toBeNull()
})

test("only a close failure for an open trusted peer blocks a same-generation reconnect", () => {
  const generation = "a".repeat(32)
  const trusted = { generation, helloAt: 123 }
  const current = socket(false, trusted)
  const broken = socket(true, trusted)
  const stale = socket(true, { generation: "b".repeat(32), helloAt: 123 })

  expect(replaceRunnerSockets([stale.socket, broken.socket, current.socket], generation)).toBe(
    false,
  )
  expect(current.closes).toEqual([[4000, "Replaced"]])
  expect(broken.closes).toEqual([[4000, "Replaced"]])
  expect(stale.closes).toEqual([[4000, "Replaced"]])

  expect(replaceRunnerSockets([stale.socket], generation)).toBe(true)
})
