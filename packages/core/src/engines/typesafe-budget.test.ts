import { expect, test } from "bun:test"

import { takeTypeSafeUtility, type TypeSafeBudget } from "./typesafe-budget"

test("normal avatar editing can exceed sixty requests without a daily wall", () => {
  let budget: TypeSafeBudget | null = null

  for (let request = 0; request < 100; request++) {
    const result = takeTypeSafeUtility(budget, 1000)

    expect(result.allowed).toBe(true)
    budget = result.budget
  }
})

test("an exhausted burst refills without waiting for the next day", () => {
  const exhausted: TypeSafeBudget = { tokens: 0, at: 1000 }

  expect(takeTypeSafeUtility(exhausted, 1500).allowed).toBe(false)
  expect(takeTypeSafeUtility(exhausted, 2000).allowed).toBe(true)
  expect(takeTypeSafeUtility(exhausted, 121000).budget.tokens).toBe(119)
})

test("clock rollback cannot create extra allowance", () => {
  const exhausted: TypeSafeBudget = { tokens: 0, at: 2000 }

  expect(takeTypeSafeUtility(exhausted, 1000)).toEqual({
    allowed: false,
    budget: { tokens: 0, at: 2000 },
  })
})
