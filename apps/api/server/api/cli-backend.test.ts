import { afterEach, expect, test } from "bun:test"

import { cloudCliConfigured, forgetCloudCli } from "./cli-backend"

afterEach(forgetCloudCli)

test("session reads share one Sandbox answer per isolate until it goes stale", async () => {
  let asked = 0
  const probe = async () => {
    asked += 1

    return true
  }

  expect(await cloudCliConfigured(probe, 0)).toBe(true)
  expect(await cloudCliConfigured(probe, 60_000)).toBe(true)
  expect(asked).toBe(1)
  expect(await cloudCliConfigured(probe, 10 * 60_000)).toBe(true)
  expect(asked).toBe(2)
})

test("a failed read answers false without being remembered", async () => {
  expect(await cloudCliConfigured(() => Promise.reject(new Error("down")), 0)).toBe(false)
  expect(await cloudCliConfigured(async () => true, 1)).toBe(true)
})
