/**
 * Webhook presets, pure: for each sender Vex knows (GitHub, Linear, Stripe), its signature
 * scheme, where a delivery's event type is read, a starting instruction, and what to set up on the
 * sender's side. `custom` is any other sender.
 */

import type { JsonValue } from "@vex/core/protocol/json"
import type { WebhookPreset } from "@vex/core/protocol/triggers"
import { hasOwnKey, isString } from "@vex/core/shared/guards"

import type { DeliveryHeaders } from "./webhooks"

/** How a delivery is signed. */
export type SignatureScheme = "hmac" | "linear" | "stripe"

/** What a preset fills in and tells the user. */
export interface PresetInfo {
  /** The sender's name, for the picker. */
  label: string
  /** A starting name for the webhook. */
  name: string
  /** A starting instruction; the user may change it. */
  instruction: string
  scheme: SignatureScheme
  /** The sender makes the signing secret, and the user pastes it into Vex (Linear, Stripe). */
  senderSecret: boolean
  /** The header or field the event type comes from, for the setup notes. */
  eventSource: string
  /** The content type to pick in the sender, when it asks. */
  contentType: string | null
  /** The events to tick in the sender. */
  events: readonly string[]
}

export const WEBHOOK_PRESETS = {
  custom: {
    label: "Any sender",
    name: "",
    instruction: "",
    scheme: "hmac",
    senderSecret: false,
    eventSource: "the X-Vex-Event header, or the body's type field",
    contentType: "application/json",
    events: [],
  },
  github: {
    label: "GitHub",
    name: "GitHub",
    instruction:
      "GitHub sent an event for {{payload.repository.full_name}}. Say in two or three lines what happened and whether it needs me. For a failed check or a review asking for changes, say what to look at first.",
    scheme: "hmac",
    senderSecret: false,
    eventSource: "the X-GitHub-Event header",
    contentType: "application/json",
    events: [
      "Pull requests",
      "Pull request reviews",
      "Pull request review comments",
      "Issue comments",
      "Check suites",
      "Workflow runs",
    ],
  },
  linear: {
    label: "Linear",
    name: "Linear",
    instruction:
      "Linear sent {{payload.type}} {{payload.action}} for {{payload.data.identifier}} {{payload.data.title}}. Say in two lines what changed and whether it needs me.",
    scheme: "linear",
    senderSecret: true,
    eventSource: "the body's type and action",
    contentType: null,
    events: ["Issues", "Comments"],
  },
  stripe: {
    label: "Stripe",
    name: "Stripe",
    instruction:
      "Stripe sent {{payload.type}} for {{payload.data.object.id}}. Say what happened in plain words. Flag failed payments, disputes and refunds.",
    scheme: "stripe",
    senderSecret: true,
    eventSource: "the body's type",
    contentType: null,
    events: [
      "invoice.payment_failed",
      "charge.dispute.created",
      "charge.refunded",
      "customer.subscription.deleted",
    ],
  },
} satisfies Record<WebhookPreset, PresetInfo>

/** A delivery's event: `pull_request` with action `closed`, `Issue` with `update`, `invoice.paid`. */
export interface DeliveryEvent {
  type: string
  action: string | null
}

/** A string field at the body's top level, cut to 80 characters; null when absent. */
function topField(payload: JsonValue, key: string): string | null {
  if (!hasOwnKey(payload, key)) return null

  const value = payload[key]

  return isString(value) && value ? value.slice(0, 80) : null
}

/** The delivery's event type and action as its sender names them; null when it names none. */
export function deliveryEvent(
  preset: WebhookPreset,
  headers: DeliveryHeaders,
  payload: JsonValue,
): DeliveryEvent | null {
  const action = topField(payload, "action")
  const fromBody = topField(payload, "type")

  const type = {
    github: headers.githubEvent,
    linear: fromBody,
    stripe: fromBody,
    custom: headers.vexEvent ?? fromBody,
  }[preset]

  if (!type) return null

  return { type: type.slice(0, 80), action: preset === "stripe" ? null : action }
}

/** The event as one word for the log: `pull_request.closed`. */
export function eventLabel(event: DeliveryEvent): string {
  return event.action ? `${event.type}.${event.action}` : event.type
}
