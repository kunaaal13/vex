/**
 * Webhook filters, pure: an event-type allow-list and JSON-Pointer equality checks, and the reason
 * a delivery was left out (for its log line).
 */

import type { JsonValue } from "@vex/core/protocol/json"
import type { FilterValue, WebhookFilters } from "@vex/core/protocol/triggers"
import { hasOwnKey, isArray, isUndefined } from "@vex/core/shared/guards"

import { type DeliveryEvent, eventLabel } from "./webhook-presets"

/** No filters: every delivery passes. */
export const NO_FILTERS: WebhookFilters = { events: [], match: [] }

/** Whether any filter is set. */
export function hasFilters(filters: WebhookFilters): boolean {
  return filters.events.length > 0 || filters.match.length > 0
}

/** One RFC 6901 reference token, unescaped (`~1` is `/`, `~0` is `~`). */
function unescapeToken(token: string): string {
  return token.replaceAll("~1", "/").replaceAll("~0", "~")
}

/**
 * The value at an RFC 6901 JSON Pointer (`/pull_request/merged`, `/commits/0/id`), following own
 * keys and array indexes only; undefined when absent.
 */
export function pointerValue(data: JsonValue, pointer: string): JsonValue | undefined {
  if (pointer === "") return data

  if (!pointer.startsWith("/")) return undefined

  let at: JsonValue | undefined = data

  for (const token of pointer.slice(1).split("/").map(unescapeToken)) {
    if (isArray(at)) {
      at = /^(0|[1-9]\d*)$/.test(token) ? at[Number(token)] : undefined
    } else {
      at = hasOwnKey(at, token) ? at[token] : undefined
    }

    if (isUndefined(at)) return undefined
  }

  return at
}

/** Whether the event is on the allow-list: its type, or `type.action`. An empty list allows all. */
export function eventAllowed(allow: readonly string[], event: DeliveryEvent | null): boolean {
  if (allow.length === 0) return true

  if (!event) return false

  return allow.includes(event.type) || allow.includes(eventLabel(event))
}

/** A filter value as the log shows it. */
function shown(value: FilterValue): string {
  return JSON.stringify(value).slice(0, 60)
}

/**
 * Why the filters leave this delivery out, or null when it passes. The reason names the event or
 * pointer, never a value from the body.
 */
export function filteredOut(
  filters: WebhookFilters,
  event: DeliveryEvent | null,
  payload: JsonValue,
): string | null {
  if (!eventAllowed(filters.events, event)) {
    return event ? `Event ${eventLabel(event)} is not on the list` : "The delivery names no event"
  }

  for (const { pointer, equals } of filters.match) {
    if (pointerValue(payload, pointer) !== equals) {
      return `${pointer || "(body)"} is not ${shown(equals)}`
    }
  }

  return null
}
