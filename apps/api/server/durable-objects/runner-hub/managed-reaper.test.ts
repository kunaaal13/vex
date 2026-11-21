import { expect, test } from "bun:test"

import {
  MANAGED_ACCESS_CHECK_MS,
  MANAGED_ACCESS_GRACE_MS,
  ManagedReaper,
  type ManagedReaperDeps,
} from "./managed-reaper"

function harness(paid: () => Promise<boolean>) {
  const data = new Map<string, unknown>()
  const state = { now: 1_000_000, removals: 0, computer: true, failRemove: false }

  const storage: ManagedReaperDeps["storage"] = {
    get: async (key) => data.get(key),
    put: async (key, value) => {
      data.set(key, value)
    },
    delete: async (keys) => keys.filter((key) => data.delete(key)).length,
  }

  const reaper = new ManagedReaper({
    storage,
    hasComputer: () => state.computer,
    access: paid,
    remove: async () => {
      if (state.failRemove) throw new Error("InstaBox is down")

      state.removals += 1
      state.computer = false
    },
    now: () => state.now,
  })

  return { reaper, state }
}

test("a paid computer is checked again a day later and never removed", async () => {
  const { reaper, state } = harness(async () => true)

  expect(await reaper.check()).toBe(state.now + MANAGED_ACCESS_CHECK_MS)
  expect(state.removals).toBe(0)
})

test("a lapsed computer is removed only after the grace period", async () => {
  const { reaper, state } = harness(async () => false)
  const lapsed = state.now

  await reaper.check()
  state.now = lapsed + MANAGED_ACCESS_GRACE_MS - 1
  await reaper.check()
  expect(state.removals).toBe(0)

  state.now = lapsed + MANAGED_ACCESS_GRACE_MS
  expect(await reaper.check()).toBeNull()
  expect(state.removals).toBe(1)
})

test("access that comes back inside the grace period restarts the clock", async () => {
  let paid = false
  const { reaper, state } = harness(async () => paid)
  const lapsed = state.now

  await reaper.check()
  paid = true
  state.now = lapsed + MANAGED_ACCESS_CHECK_MS
  await reaper.check()
  paid = false
  state.now = lapsed + MANAGED_ACCESS_GRACE_MS
  await reaper.check()
  expect(state.removals).toBe(0)
})

test("an access check that cannot be answered never counts as a lapse", async () => {
  const { reaper, state } = harness(() => Promise.reject(new Error("D1 unavailable")))

  for (let day = 0; day < 20; day++) {
    state.now += MANAGED_ACCESS_CHECK_MS
    await reaper.check()
  }

  expect(state.removals).toBe(0)
})

test("a deleted identity removes the computer at the next check, retrying a failed removal", async () => {
  const { reaper, state } = harness(async () => true)

  state.failRemove = true
  await reaper.retire()
  expect(await reaper.check()).toBeGreaterThan(state.now)
  expect(state.removals).toBe(0)

  state.failRemove = false
  state.now += MANAGED_ACCESS_CHECK_MS
  expect(await reaper.check()).toBeNull()
  expect(state.removals).toBe(1)
})

test("a check that is not due yet does nothing", async () => {
  const { reaper, state } = harness(() => Promise.reject(new Error("should not be asked")))

  await reaper.schedule(state.now + 1_000)
  expect(await reaper.check()).toBe(state.now + 1_000)
})
