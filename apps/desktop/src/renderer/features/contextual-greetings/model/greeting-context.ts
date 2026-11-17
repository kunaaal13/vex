import {
  GREETING_JEV_ENABLED,
  GreetingContext,
  GreetingContextInput,
} from "@vex/core/jev/greeting-schema"
import { z } from "zod"

const MAX_AGE = 6 * 60 * 60 * 1000
const StoredContext = z.object({ context: GreetingContext, at: z.number() })
const requests = new Map<string, number>()
const activeAccounts = new Map<string, symbol>()

function key(userId: string): string {
  return `vex:greeting-context:${userId}`
}

/** Start account-scoped capture; teardown clears cached data and retires pending results. */
export function startGreetingSession(userId: string): () => void {
  const session = Symbol(userId)

  activeAccounts.set(userId, session)

  return () => {
    if (activeAccounts.get(userId) !== session) return

    activeAccounts.delete(userId)
    requests.set(userId, (requests.get(userId) ?? 0) + 1)

    try {
      window.localStorage.removeItem(key(userId))
      window.localStorage.removeItem(`vex:greeting-history:${userId}`)
    } catch {
      // Storage may be blocked; the in-memory gate still retires the account.
    }
  }
}

/** Read only a fresh, account-scoped classification while contextual greetings are enabled. */
export function readGreetingContext(userId: string): GreetingContext | null {
  if (!GREETING_JEV_ENABLED) return null

  try {
    const raw = window.localStorage.getItem(key(userId))

    if (!raw) return null

    const parsed = StoredContext.safeParse(JSON.parse(raw))

    if (!parsed.success) {
      window.localStorage.removeItem(key(userId))

      return null
    }

    const age = Date.now() - parsed.data.at

    if (age >= 0 && age < MAX_AGE) return parsed.data.context

    window.localStorage.removeItem(key(userId))

    return null
  } catch {
    try {
      window.localStorage.removeItem(key(userId))
    } catch {
      // Blocked storage must not prevent an ordinary greeting.
    }

    return null
  }
}

/** Prepare before submission; invoke only after the home request is accepted. */
export function prepareGreetingCapture(
  userId: string,
  text: string,
  classify: (input: GreetingContextInput) => Promise<GreetingContext | null>,
): () => Promise<void> {
  const session = activeAccounts.get(userId)

  return async () => {
    if (!session || activeAccounts.get(userId) !== session) return

    await captureGreetingContext(userId, text, classify)
  }
}

/** Classify an accepted home request in the background, keeping only the latest result. */
export async function captureGreetingContext(
  userId: string,
  text: string,
  classify: (input: GreetingContextInput) => Promise<GreetingContext | null>,
): Promise<void> {
  if (!GREETING_JEV_ENABLED || !activeAccounts.has(userId)) return

  const request = (requests.get(userId) ?? 0) + 1

  requests.set(userId, request)

  try {
    window.localStorage.removeItem(key(userId))
    const input = GreetingContextInput.safeParse({ text: text.slice(0, 2000) })

    if (!input.success) return

    const result = await classify(input.data)
    const context = GreetingContext.safeParse(result)

    if (!context.success || requests.get(userId) !== request) return

    window.localStorage.setItem(
      key(userId),
      JSON.stringify({ context: context.data, at: Date.now() }),
    )
  } catch {
    // The normal local greeting remains available if classification or storage fails.
  }
}
