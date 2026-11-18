/**
 * One JSON call to a provider's HTTP API, shared by the three adapters. Every failure names the
 * provider, the method and the path, so a broken wire shape never reads as a running box.
 */

import type { BoxStatus } from "@vex/core/sandbox/provider"
import { errorMessage } from "@vex/core/utils/errors"
import { isError, isUndefined } from "@vex/core/utils/guards"
import type { z } from "zod"

/** A value a provider's request body can hold. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

/** Where one provider's API answers and the token it takes. */
export interface ProviderHttp {
  provider: string
  base: string
  token: string
  timeoutMs: number
}

/** A call that times out is reported as one, so a create can be retried instead of lost. */
const DEFAULT_TIMEOUT_MS = 30_000

interface CallOptions {
  body?: JsonValue
  headers?: Record<string, string>
}

interface Answer {
  status: number
  text: string
}

export interface ProviderOptions {
  token: string
  /** A loopback fake server in tests; anything else has to be the provider's own host. */
  base?: string
  timeoutMs?: number
}

/**
 * Binds a call to the provider's own host, or to a loopback fake server, so a caller's string can
 * never take the bearer token somewhere else.
 */
export function providerHttp(
  options: ProviderOptions & { provider: string; host: string },
): ProviderHttp {
  const base = options.base ?? `https://${options.host}`
  let url: URL

  try {
    url = new URL(base)
  } catch {
    throw new Error(`${options.provider} base "${base}" is not a URL`)
  }

  const loopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]"

  if (!loopback && `${url.protocol}//${url.host}` !== `https://${options.host}`)
    throw new Error(
      `${options.provider} base "${base}" is neither https://${options.host} nor a loopback fake server`,
    )

  return {
    provider: options.provider,
    base: base.replace(/\/+$/, ""),
    token: options.token,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  }
}

/** Link-local and metadata addresses a provider's box must never be reached at. */
function isMetadataHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "")

  return (
    host === "metadata.google.internal" ||
    host.startsWith("169.254.") ||
    host.startsWith("::ffff:169.254.") ||
    host === "fd00:ec2::254"
  )
}

/** A provider-supplied box address, refused unless it is https and not a metadata service. */
export function boxEndpoint(provider: string, boxId: string, address: string): string {
  let url: URL

  try {
    url = new URL(address)
  } catch {
    throw new Error(
      `${provider} returned address "${address}" for box ${boxId}, which is not a URL`,
    )
  }

  if (url.protocol !== "https:")
    throw new Error(`${provider} returned a non-https address "${address}" for box ${boxId}`)

  if (isMetadataHost(url.hostname))
    throw new Error(`${provider} returned the metadata address "${address}" for box ${boxId}`)

  return address
}

/** A path segment carrying an id, encoded so an id can never add or move a path. */
export function boxPath(prefix: string, boxId: string, action?: string): string {
  const base = `${prefix}/${encodeURIComponent(boxId)}`

  return isUndefined(action) ? base : `${base}/${action}`
}

function isTimeout(cause: unknown): boolean {
  return isError(cause) && cause.name === "TimeoutError"
}

async function request(
  http: ProviderHttp,
  method: "GET" | "POST" | "DELETE",
  path: string,
  options: CallOptions,
): Promise<Answer> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${http.token}`,
    accept: "application/json",
    ...options.headers,
  }
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(http.timeoutMs) }

  if (!isUndefined(options.body)) {
    headers["content-type"] = "application/json"
    init.body = JSON.stringify(options.body)
  }

  let response: Response

  try {
    response = await fetch(`${http.base}${path}`, init)
  } catch (cause) {
    if (isTimeout(cause)) throw cause

    throw new Error(
      `${http.provider} did not answer ${method} ${path}: ${errorMessage(cause, "the request failed")}`,
    )
  }

  return { status: response.status, text: await response.text() }
}

function succeeded(answer: Answer): boolean {
  return answer.status >= 200 && answer.status < 300
}

function failure(http: ProviderHttp, method: string, path: string, answer: Answer): Error {
  const detail = answer.text.slice(0, 200) || "no body"

  return new Error(`${http.provider} answered ${answer.status} to ${method} ${path}: ${detail}`)
}

function parseAnswer<T>(
  http: ProviderHttp,
  method: string,
  path: string,
  schema: z.ZodType<T>,
  text: string,
): T {
  const raw: unknown = JSON.parse(text)
  const parsed = schema.safeParse(raw)

  if (!parsed.success)
    throw new Error(
      `${http.provider} answered ${method} ${path} in a shape we cannot read: ${parsed.error.message.slice(0, 300)}`,
    )

  return parsed.data
}

/** Calls one endpoint and parses its answer, failing on every non-2xx including a missing box. */
export async function callJson<T>(
  http: ProviderHttp,
  method: "GET" | "POST",
  path: string,
  schema: z.ZodType<T>,
  options: CallOptions = {},
): Promise<T> {
  const answer = await request(http, method, path, options)

  if (!succeeded(answer)) throw failure(http, method, path, answer)

  return parseAnswer(http, method, path, schema, answer.text)
}

/** Calls one endpoint and answers null when the provider says the box is not there. */
export async function callJsonOrNull<T>(
  http: ProviderHttp,
  method: "GET" | "POST",
  path: string,
  schema: z.ZodType<T>,
  options: CallOptions = {},
): Promise<T | null> {
  const answer = await request(http, method, path, options)

  if (answer.status === 404) return null

  if (!succeeded(answer)) throw failure(http, method, path, answer)

  return parseAnswer(http, method, path, schema, answer.text)
}

/** Calls one endpoint that answers no body. A box the provider no longer has counts as done. */
export async function callVoid(
  http: ProviderHttp,
  method: "POST" | "DELETE",
  path: string,
  options: CallOptions = {},
): Promise<void> {
  const answer = await request(http, method, path, options)

  if (answer.status === 404 || succeeded(answer)) return

  throw failure(http, method, path, answer)
}

/**
 * Creates once, and on a timeout repeats with the same idempotency key. A box the provider already
 * made for that key comes back as a 409 and is adopted, so a create that outlived our timer still
 * has a name instead of billing on its own.
 */
export async function createJson<T>(
  http: ProviderHttp,
  path: string,
  schema: z.ZodType<T>,
  body: JsonValue,
  idempotencyKey: string,
): Promise<T> {
  const options: CallOptions = { body, headers: { "idempotency-key": idempotencyKey } }

  async function attempt(): Promise<Answer | null> {
    try {
      return await request(http, "POST", path, options)
    } catch (cause) {
      if (isTimeout(cause)) return null

      throw cause
    }
  }

  function adopt(answer: Answer): T | null {
    if (answer.status === 409 || succeeded(answer))
      return parseAnswer(http, "POST", path, schema, answer.text)

    return null
  }

  const first = await attempt()

  if (first !== null) {
    const adopted = adopt(first)

    if (adopted !== null) return adopted

    throw failure(http, "POST", path, first)
  }

  const second = await attempt()

  if (second === null)
    throw new Error(
      `${http.provider} did not answer the create twice; a box may exist under idempotency key ${idempotencyKey}`,
    )

  const adopted = adopt(second)

  if (adopted === null) throw failure(http, "POST", path, second)

  return adopted
}

/**
 * Refuses a lifecycle call the provider did not carry out, so a no-op cannot read as a saving. A
 * gone box counts as suspended, because there is nothing left to put down, but never as running.
 */
export function requireState(
  http: ProviderHttp,
  boxId: string,
  status: BoxStatus,
  wanted: "running" | "suspended",
): BoxStatus {
  if (status.state === wanted || (wanted === "suspended" && status.state === "gone")) return status

  throw new Error(`${http.provider} left box ${boxId} ${status.state} after asking for ${wanted}`)
}
