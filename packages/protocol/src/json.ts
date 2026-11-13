import { z } from "zod"

/**
 * Any JSON value: what a tool call's input and output are, since they come from a model or a CLI
 * as JSON and go into the event log as JSON.
 */
export const JsonValue = z.json()

export type JsonValue = z.infer<typeof JsonValue>

/**
 * Raw input from a model, a CLI or a JSON-RPC peer, as a JSON value: as is when it already is one,
 * else through a JSON round trip (dropping what JSON cannot hold), else `null`.
 */
export function toJsonValue(value: unknown): JsonValue {
  const parsed = JsonValue.safeParse(value)

  if (parsed.success) return parsed.data

  try {
    return JsonValue.parse(JSON.parse(JSON.stringify(value) ?? "null"))
  } catch {
    return null
  }
}
