// The page's side of the background effects worker: one worker, started on first use, that decodes
// an image once and renders effects from it. Renders are cached per image revision, so flipping
// between effects the user already looked at resolves from memory instead of from the worker.

import {
  type BackgroundEffect,
  effectThemeKey,
  pruneByRevision,
  type WorkerMessage,
  type WorkerResponse,
} from "./background-effects-types"

/** The image to effect: a picked file, the bytes read from one, or a slice of a larger buffer. */
export type BackgroundSourceBytes = Blob | ArrayBuffer | Uint8Array

/** A request the worker has not answered yet. */
interface PendingRequest {
  resolve: (result: Blob | undefined) => void
  reject: (error: Error) => void
}

let worker: Worker | null = null
let nextRequestId = 0
let activeObjectUrl: string | null = null

const pending = new Map<number, PendingRequest>()
const loadedSources = new Map<string, Promise<void>>()
const renderedEffects = new Map<string, Promise<Blob>>()

/** Terminates the worker and rejects everything it owed, so no caller waits forever. */
function stopWorker(message: string): void {
  worker?.terminate()
  worker = null

  // The caches describe what that worker had decoded and rendered. They die with it: a source
  // cached as loaded would otherwise skip its load message on the next worker, which then answers
  // "source is not loaded" and fails the same way on every retry.
  loadedSources.clear()
  renderedEffects.clear()

  const owed = [...pending.values()]

  pending.clear()

  for (const waiting of owed) waiting.reject(new Error(message))
}

/** The worker, started on first use. One is enough: it renders one thing at a time anyway. */
function backgroundWorker(): Worker {
  if (worker) return worker

  const created = new Worker(new URL("./background-effects.worker.ts", import.meta.url), {
    type: "module",
  })

  created.addEventListener("message", ({ data }: MessageEvent<WorkerResponse>) => {
    const waiting = pending.get(data.id)

    if (!waiting) return

    pending.delete(data.id)

    if (data.error !== undefined) waiting.reject(new Error(data.error))
    else waiting.resolve(data.result)
  })

  // A worker that throws or dies leaves every request it was holding unanswered, so the page drops
  // it and rejects them; the next render starts a new one.
  created.addEventListener("error", (event) => {
    event.preventDefault()
    stopWorker(event.message || "The background effect worker stopped.")
  })

  created.addEventListener("messageerror", () => {
    stopWorker("The background effect worker sent a reply the page could not read.")
  })

  worker = created

  return created
}

/** Sends one message and resolves with the reply's blob (none for a load). */
function sendRequest(
  message: WorkerMessage,
  transfer: Transferable[] = [],
): Promise<Blob | undefined> {
  const id = ++nextRequestId
  const target = backgroundWorker()

  return new Promise<Blob | undefined>((resolve, reject) => {
    pending.set(id, { resolve, reject })

    try {
      target.postMessage({ ...message, id }, transfer)
    } catch (error) {
      // A buffer the page cannot hand over (already detached, say) fails here, not in the worker.
      pending.delete(id)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * The bytes as an `ArrayBuffer` this module owns. The buffer is handed to the worker, which detaches
 * it, so a caller's own buffer is copied rather than transferred and stays usable.
 */
async function toBuffer(bytes: BackgroundSourceBytes): Promise<ArrayBuffer> {
  if (bytes instanceof Blob) return bytes.arrayBuffer()

  if (bytes instanceof ArrayBuffer) return bytes.slice(0)

  return new Uint8Array(bytes).buffer
}

/** A transient fetch or worker error must remain retryable, so a rejected entry leaves the cache. */
function forgetOnReject<K>(map: Map<K, Promise<unknown>>, key: K): void {
  const entry = map.get(key)

  entry?.catch(() => {
    if (map.get(key) === entry) map.delete(key)
  })
}

/** Decodes `bytes` into the worker under `sourceKey`, once per key. */
export async function loadBackgroundSource(
  sourceKey: string,
  bytes: BackgroundSourceBytes,
): Promise<void> {
  const loading = loadedSources.get(sourceKey)

  if (loading) return loading

  const started = (async () => {
    const buffer = await toBuffer(bytes)

    await sendRequest({ kind: "load", sourceKey, bytes: buffer }, [buffer])
  })()

  loadedSources.set(sourceKey, started)
  pruneByRevision(loadedSources)
  forgetOnReject(loadedSources, sourceKey)

  return started
}

/**
 * `effect` over the image at `sourceKey`, as a PNG. `bytes` is read only the first time a key is
 * seen; after that the worker already has the image and the call is a cache lookup.
 */
export async function renderBackgroundEffect(
  sourceKey: string,
  bytes: BackgroundSourceBytes,
  effect: BackgroundEffect,
  light: boolean,
): Promise<Blob> {
  const themeKey = effectThemeKey(effect, light)
  const cacheKey = `${sourceKey}:${effect}:${themeKey}`
  const cached = renderedEffects.get(cacheKey)

  if (cached) return cached

  const rendering = loadBackgroundSource(sourceKey, bytes).then(async () => {
    const result = await sendRequest({ kind: "render", sourceKey, effect, light: themeKey })

    if (!result) throw new Error("The background effect returned no image.")

    return result
  })

  renderedEffects.set(cacheKey, rendering)
  pruneByRevision(renderedEffects)
  forgetOnReject(renderedEffects, cacheKey)

  return rendering
}

/** An object URL for a rendered blob, revoking the one before it: one background shows at a time. */
export function backgroundEffectUrl(blob: Blob): string {
  clearBackgroundEffectUrl()

  activeObjectUrl = URL.createObjectURL(blob)

  return activeObjectUrl
}

/** Revokes the URL from `backgroundEffectUrl`, if there is one. */
export function clearBackgroundEffectUrl(): void {
  if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl)

  activeObjectUrl = null
}

/** Stops the worker, rejects what it owed and drops every cache. The next render starts afresh. */
export function disposeBackgroundEffects(): void {
  stopWorker("The background effect worker was stopped.")
  loadedSources.clear()
  renderedEffects.clear()
  clearBackgroundEffectUrl()
}
