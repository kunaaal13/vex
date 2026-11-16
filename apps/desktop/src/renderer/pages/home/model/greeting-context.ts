import {
  GREETING_JEV_ENABLED,
  GreetingContext,
  GreetingContextInput,
} from "@vex/protocol/hub-socket"
import { z } from "zod"

const MAX_AGE = 6 * 60 * 60 * 1000
const StoredContext = z.object({ context: GreetingContext, at: z.number() })
const requests = new Map<string, number>()

function key(userId: string): string {
  return `vex:greeting-context:${userId}`
}

/** Read only a fresh, account-scoped classification while the experiment is enabled. */
export function readGreetingContext(userId: string): GreetingContext | null {
  if (!GREETING_JEV_ENABLED) return null

  try {
    const raw = localStorage.getItem(key(userId))

    if (!raw) return null

    const parsed = StoredContext.safeParse(JSON.parse(raw))

    if (!parsed.success) return null

    const age = Date.now() - parsed.data.at

    return age >= 0 && age < MAX_AGE ? parsed.data.context : null
  } catch {
    return null
  }
}

/** Classify an accepted home request in the background, keeping only the latest result. */
export async function captureGreetingContext(
  userId: string,
  text: string,
  classify: (input: GreetingContextInput) => Promise<GreetingContext | null>,
): Promise<void> {
  if (!GREETING_JEV_ENABLED) return

  const request = (requests.get(userId) ?? 0) + 1

  requests.set(userId, request)

  try {
    localStorage.removeItem(key(userId))
    const input = GreetingContextInput.safeParse({ text })

    if (!input.success) return

    const result = await classify(input.data)
    const context = GreetingContext.safeParse(result)

    if (!context.success || requests.get(userId) !== request) return

    localStorage.setItem(key(userId), JSON.stringify({ context: context.data, at: Date.now() }))
  } catch {
    // The normal local greeting remains available if classification or storage fails.
  }
}
