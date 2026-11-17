import { z } from "zod"

import { ThreadId } from "../chat/ids"

/**
 * What happened to one delivery: it ran, was a repeat of one seen lately (200, ignored), came while
 * the chat was busy (409), came while the user paused the bot (200, skipped), had no or a wrong
 * signature on a webhook that requires one (401), carried a timestamp outside the replay window
 * (401), was left out by the webhook's filters or had nothing to act on (200), or went to the chats
 * linked to its pull request or issue instead of the webhook's own chat (202).
 */
export const WebhookDeliveryOutcome = z.enum([
  "accepted",
  "duplicate",
  "busy",
  "paused",
  "unsigned",
  "bad_signature",
  "stale",
  "ignored",
  "linked",
])

export type WebhookDeliveryOutcome = z.infer<typeof WebhookDeliveryOutcome>

/**
 * Who sends to a webhook: any sender (`custom`), or one of the services whose signature scheme and
 * event names Vex knows.
 */
export const WebhookPreset = z.enum(["custom", "github", "linear", "stripe"])

export type WebhookPreset = z.infer<typeof WebhookPreset>

/** A JSON-Pointer filter value: a delivery passes when the field equals it exactly. */
export const FilterValue = z.union([z.string().max(200), z.number(), z.boolean(), z.null()])

export type FilterValue = z.infer<typeof FilterValue>

/** One JSON-Pointer equality filter (`/action` equals `"opened"`). */
export const PointerFilter = z.object({
  /** RFC 6901: empty for the whole body, else `/` then keys, `~1` for `/` and `~0` for `~`. */
  pointer: z
    .string()
    .trim()
    .max(200)
    .regex(/^(\/[^/]*)*$/, "A pointer starts with /, like /action"),
  equals: FilterValue,
})

export type PointerFilter = z.infer<typeof PointerFilter>

/**
 * Which deliveries a webhook acts on. `events` is an allow-list of event types (`pull_request`, or
 * `pull_request.closed` for one action); empty lets every event through. Every `match` must hold.
 */
export const WebhookFilters = z.object({
  events: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  match: z.array(PointerFilter).max(10).default([]),
})

export type WebhookFilters = z.infer<typeof WebhookFilters>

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
  /** Deliveries must carry a signature made with the webhook's signing secret. */
  signed: z.boolean(),
  /** The sender, which sets the signature scheme and where the event type is read from. */
  preset: WebhookPreset,
  filters: WebhookFilters,
  /** The newest deliveries first. */
  deliveries: z.array(WebhookDelivery),
})

export type Webhook = z.infer<typeof Webhook>

export const CreateWebhookInput = z.object({
  name: z.string().trim().min(1).max(80),
  instruction: z.string().trim().min(1).max(4000),
  /**
   * Require signed deliveries from the start, with a signing secret made here (custom, GitHub).
   * Linear and Stripe make their own secret, which the user pastes in afterwards.
   */
  signed: z.boolean().optional(),
  preset: WebhookPreset.default("custom"),
  filters: WebhookFilters.optional(),
})

export type CreateWebhookInput = z.input<typeof CreateWebhookInput>

/** Change a webhook's name, instruction or filters; what is left out stays. */
export const UpdateWebhookInput = z.object({
  id: z.int(),
  name: z.string().trim().min(1).max(80).optional(),
  instruction: z.string().trim().min(1).max(4000).optional(),
  filters: WebhookFilters.optional(),
})

export type UpdateWebhookInput = z.input<typeof UpdateWebhookInput>

export const WebhookIdInput = z.object({ id: z.int() })

export type WebhookIdInput = z.infer<typeof WebhookIdInput>

/**
 * Turn signature checks on (with a new signing secret each time) or off. `secret` is the sender's
 * own signing secret, for senders that make it themselves (Linear, Stripe); without it one is made.
 */
export const WebhookSigningInput = z.object({
  id: z.int(),
  signed: z.boolean(),
  secret: z.string().trim().min(8).max(200).optional(),
})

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
