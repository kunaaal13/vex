import { z } from "zod"

import { ThreadId } from "./ids"

/**
 * What happened to one delivery: it ran, was a repeat of one seen lately (200, ignored), came while
 * the chat was busy (409), came while the user paused the bot (200, skipped), or had no or a wrong
 * signature on a webhook that requires one (401).
 */
export const WebhookDeliveryOutcome = z.enum([
  "accepted",
  "duplicate",
  "busy",
  "paused",
  "unsigned",
  "bad_signature",
])

export type WebhookDeliveryOutcome = z.infer<typeof WebhookDeliveryOutcome>

/** One entry of a webhook's deliveries log. `reason` is a short note, never the body. */
export const WebhookDelivery = z.object({
  id: z.int(),
  at: z.int(),
  outcome: WebhookDeliveryOutcome,
  reason: z.string().nullable(),
})

export type WebhookDelivery = z.infer<typeof WebhookDelivery>

/** A webhook: a secret URL that starts a background turn in its own chat when something POSTs to it. */
export const Webhook = z.object({
  id: z.int(),
  name: z.string(),
  /** What the bot should do with what arrives; may use `{{payload.a.b}}` placeholders. */
  instruction: z.string(),
  threadId: ThreadId,
  createdAt: z.int(),
  /** The last delivery, if any. */
  lastAt: z.int().nullable(),
  /** Deliveries must carry an HMAC-SHA256 signature made with the webhook's signing secret. */
  signed: z.boolean(),
  /** The newest deliveries first. */
  deliveries: z.array(WebhookDelivery),
})

export type Webhook = z.infer<typeof Webhook>

export const CreateWebhookInput = z.object({
  name: z.string().trim().min(1).max(80),
  instruction: z.string().trim().min(1).max(4000),
  /** Require signed deliveries from the start. */
  signed: z.boolean().optional(),
})

export type CreateWebhookInput = z.infer<typeof CreateWebhookInput>

export const WebhookIdInput = z.object({ id: z.int() })

export type WebhookIdInput = z.infer<typeof WebhookIdInput>

/** Turn signature checks on (with a new signing secret each time) or off. */
export const WebhookSigningInput = z.object({ id: z.int(), signed: z.boolean() })

export type WebhookSigningInput = z.infer<typeof WebhookSigningInput>

/**
 * A webhook's URL path (`/hooks/...`) and signing secret, each shown once: only the URL secret's
 * hash is kept, and the signing secret never leaves the bot again. Null when not made this time.
 */
export const CreatedWebhook = z.object({
  webhook: Webhook,
  path: z.string().nullable(),
  signingSecret: z.string().nullable(),
})

export type CreatedWebhook = z.infer<typeof CreatedWebhook>
