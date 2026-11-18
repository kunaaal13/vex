/**
 * One JSON call to a provider's HTTP API, shared by the three adapters. Every failure names the
 * provider, the method and the path, so a broken wire shape never reads as a running box.
 */

import { isUndefined } from "@vex/core/utils/guards"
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
}

const TIMEOUT_MS = 30_000

async function send(
  http: ProviderHttp,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: JsonValue,
): Promise<string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${http.token}`,
    accept: "application/json",
  }
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) }

  if (!isUndefined(body)) {
    headers["content-type"] = "application/json"
    init.body = JSON.stringify(body)
  }

  const response = await fetch(`${http.base}${path}`, init)
  const text = await response.text()

  if (!response.ok)
    throw new Error(
      `${http.provider} answered ${response.status} to ${method} ${path}: ${text.slice(0, 200)}`,
    )

  return text
}

/** Calls one endpoint and parses its answer, naming the field when the shape is not the one we read. */
export async function callJson<T>(
  http: ProviderHttp,
  method: "GET" | "POST",
  path: string,
  schema: z.ZodType<T>,
  body?: JsonValue,
): Promise<T> {
  const text = await send(http, method, path, body)
  const raw: unknown = JSON.parse(text)
  const parsed = schema.safeParse(raw)

  if (!parsed.success)
    throw new Error(
      `${http.provider} answered ${method} ${path} in a shape we cannot read: ${parsed.error.message.slice(0, 300)}`,
    )

  return parsed.data
}

/** Calls one endpoint that answers no body: resume, suspend, destroy. */
export async function callVoid(
  http: ProviderHttp,
  method: "POST" | "DELETE",
  path: string,
): Promise<void> {
  await send(http, method, path)
}
