import { z } from "zod"

const CAPACITY = 120
const REFILL_PER_MS = 1 / 1000

/** Persisted per-account, per-utility burst allowance; contains no request content. */
export const TypeSafeBudget = z.object({
  tokens: z.number().min(0).max(CAPACITY),
  at: z.number().finite(),
})

export type TypeSafeBudget = z.infer<typeof TypeSafeBudget>

/** Admit a utility call, refilling one token per second without a daily quota. */
export function takeTypeSafeUtility(
  previous: TypeSafeBudget | null,
  now: number,
): { allowed: boolean; budget: TypeSafeBudget } {
  const at = Math.max(now, previous?.at ?? now)
  const elapsed = at - (previous?.at ?? at)
  const tokens = Math.min(CAPACITY, (previous?.tokens ?? CAPACITY) + elapsed * REFILL_PER_MS)
  const allowed = tokens >= 1

  return { allowed, budget: { tokens: allowed ? tokens - 1 : tokens, at } }
}
