import { z } from "zod"

import { ThreadId } from "./ids"

/** A webhook: a secret URL that starts a background turn in its own chat when something POSTs to it. */
export const Webhook = z.object({
  id: z.int(),
  name: z.string(),
  /** What the bot should do with what arrives. */
  instruction: z.string(),
  threadId: ThreadId,
  createdAt: z.int(),
  /** The last delivery, if any. */
  lastAt: z.int().nullable(),
})

export type Webhook = z.infer<typeof Webhook>

export const CreateWebhookInput = z.object({
  name: z.string().trim().min(1).max(80),
  instruction: z.string().trim().min(1).max(4000),
})

export type CreateWebhookInput = z.infer<typeof CreateWebhookInput>

export const WebhookIdInput = z.object({ id: z.int() })

export type WebhookIdInput = z.infer<typeof WebhookIdInput>

/** A new webhook's URL path (`/hooks/...`), shown once: only its hash is kept. */
export const CreatedWebhook = z.object({ webhook: Webhook, path: z.string() })

export type CreatedWebhook = z.infer<typeof CreatedWebhook>
