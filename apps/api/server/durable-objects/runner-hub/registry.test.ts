import { afterEach, expect, spyOn, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { RunnerRegistry } from "./registry"

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function socket(fails = false) {
  const closes: [number, string][] = []
  const close = (code: number, reason: string) => {
    closes.push([code, reason])

    if (fails) throw new Error("Fixture close failed")
  }

  // SAFETY: this registry removal fixture uses only the close method on each socket.
  return { closes, socket: { close } as WebSocket }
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
