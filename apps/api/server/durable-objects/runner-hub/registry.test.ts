import { afterEach, expect, spyOn, test } from "bun:test"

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
    storage.sql,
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

test("a registry delete failure does not pretend to remove the runner or close its socket", () => {
  const { registry, storage, tagged } = fixture()
  const live = socket()

  tagged.set("removed", [live.socket])
  storage.sql.exec(`CREATE TRIGGER fail_runner_delete BEFORE DELETE ON runners
    BEGIN SELECT RAISE(ABORT, 'Fixture registry delete failed'); END`)

  expect(() => registry.deleteRunner("removed")).toThrow("Fixture registry delete failed")
  expect(registry.isPaired("removed")).toBe(true)
  expect(live.closes).toEqual([])
})
