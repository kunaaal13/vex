import { expect, test } from "bun:test"

import type { TypeSafeBudget } from "@vex/core/engines/typesafe-budget"

import { claimUtilityAllowance, type UtilityBudgetStorage } from "./utility-budget"

/** Serial transactions model the storage seam without mocking policy or the workflow. */
function budgetStorage(): UtilityBudgetStorage {
  let values = new Map<string, TypeSafeBudget>()
  let tail = Promise.resolve()

  return {
    transaction: (closure) => {
      const work = tail.then(async () => {
        const draft = new Map(values)
        const result = await closure({
          get: async (key) => draft.get(key),
          put: async (key, value) => {
            draft.set(key, value)
          },
        })

        values = draft

        return result
      })

      tail = work.then(
        () => undefined,
        () => undefined,
      )

      return work
    },
  }
}

test("concurrent utility claims share one persisted burst and refill without a daily quota", async () => {
  const storage = budgetStorage()
  const claims = await Promise.all(
    Array.from({ length: 121 }, () => claimUtilityAllowance(storage, "avatar", () => 1000)),
  )

  expect(claims.filter(Boolean)).toHaveLength(120)
  expect(await claimUtilityAllowance(storage, "avatar", () => 1500)).toBe(false)
  expect(await claimUtilityAllowance(storage, "avatar", () => 2000)).toBe(true)
  expect(await claimUtilityAllowance(storage, "greeting", () => 2000)).toBe(true)
})
