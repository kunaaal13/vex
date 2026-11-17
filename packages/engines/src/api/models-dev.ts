import { MODELS_DEV_URL, ModelsDevTable, trimModelsDev } from "@vex/core/engines/model-facts"

/**
 * Effectful: fetches models.dev and keeps the trimmed catalog for a day. Two layers: this
 * isolate's memory, then the Cache API (per data centre, shared by every user and Durable Object
 * there). No secrets are involved; any failure returns null and callers keep today's guesses.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** After a failed fetch, wait this long before trying models.dev again. */
const RETRY_MS = 10 * 60 * 1000

const CACHE_NAME = "models-dev"

/** A made-up URL: the Cache API keys entries by request, and this one never goes on the wire. */
const CACHE_KEY = "https://models-dev.cache/api-trimmed.json"

let memory: { table: ModelsDevTable | null; until: number } | null = null
let inFlight: Promise<ModelsDevTable | null> | null = null

/** The trimmed catalog from the Cache API, or null when it is missing, stale or unreadable. */
async function fromCache(): Promise<ModelsDevTable | null> {
  try {
    const cache = await caches.open(CACHE_NAME)
    const hit = await cache.match(CACHE_KEY)

    if (!hit) return null

    const parsed = ModelsDevTable.safeParse(await hit.json())

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Stores the trimmed catalog for a day; a cache that refuses is not an error. */
async function toCache(table: ModelsDevTable): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME)

    const response = new Response(JSON.stringify(table), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${DAY_MS / 1000}`,
      },
    })

    await cache.put(CACHE_KEY, response)
  } catch {
    // Memory still holds it for this isolate.
  }
}

/** Fetches the full catalog (about 6 MB) and trims it to the providers engines use. */
async function fromModelsDev(): Promise<ModelsDevTable | null> {
  try {
    const response = await fetch(MODELS_DEV_URL, { signal: AbortSignal.timeout(15_000) })

    if (!response.ok) return null

    const table = trimModelsDev(await response.json())

    if (Object.keys(table).length === 0) return null

    await toCache(table)

    return table
  } catch {
    return null
  }
}

/** Keeps a result in memory: a catalog for a day, a miss for `RETRY_MS`. */
function remember(table: ModelsDevTable | null): ModelsDevTable | null {
  memory = { table, until: Date.now() + (table ? DAY_MS : RETRY_MS) }

  return table
}

async function load(): Promise<ModelsDevTable | null> {
  const cached = await fromCache()

  if (cached) return remember(cached)

  const fetched = await fromModelsDev()

  return remember(fetched)
}

/**
 * The trimmed models.dev catalog, at most a day old, or null when models.dev cannot be reached.
 * Concurrent callers share one fetch.
 */
export async function loadModelsDev(): Promise<ModelsDevTable | null> {
  if (memory && memory.until > Date.now()) return memory.table

  inFlight ??= load().finally(() => {
    inFlight = null
  })

  return inFlight
}
