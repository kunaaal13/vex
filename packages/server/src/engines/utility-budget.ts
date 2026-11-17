import { takeTypeSafeUtility, TypeSafeBudget } from "@vex/core/engines/typesafe-budget"

interface BudgetTransaction {
  get(key: string): Promise<TypeSafeBudget | undefined>
  put(key: string, value: TypeSafeBudget): Promise<void>
}

/** The account owner's transactional budget storage, independent of its other Durable Object capabilities. */
export interface UtilityBudgetStorage {
  transaction<T>(closure: (storage: BudgetTransaction) => Promise<T>): Promise<T>
}

/** Atomically claim the account's avatar or greeting allowance, persisting refill and denied claims too. */
export function claimUtilityAllowance(
  storage: UtilityBudgetStorage,
  utility: "avatar" | "greeting",
  now: () => number = Date.now,
): Promise<boolean> {
  const key = `typesafe-budget:${utility}`

  return storage.transaction(async (transaction) => {
    const stored = await transaction.get(key)
    const previous = stored ? TypeSafeBudget.parse(stored) : null
    const result = takeTypeSafeUtility(previous, now())

    await transaction.put(key, result.budget)

    return result.allowed
  })
}
