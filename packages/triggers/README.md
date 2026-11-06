# @kriyabot/triggers

Things outside Kriyabot that start a bot's turn. Each runs as a background turn in its own chat.

| Import                             | Contents                                                                                                              | Kind      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/triggers/webhooks`      | `webhookPath`, `parseWebhookPath`, `deliveryId(headers)`, `webhookPrompt(hook, delivery)`, `WEBHOOK_BODY_MAX`         | pure      |
| `@kriyabot/triggers/webhook-store` | `webhookRows`, `webhookRow`, `insertWebhook`, `setWebhookSecret`, `markWebhookDelivery`, `deleteWebhook`, `toWebhook` | effectful |

- A webhook URL is `/hooks/<userId>/<botId>/<hookId>/<secret>`. The secret is shown once; the BotAgent keeps its SHA-256.
- A delivery is POST, at most 64 KB. A sender's delivery id header (`Idempotency-Key`, `X-GitHub-Delivery`, …), or else the body's hash, makes a retried delivery run once.
- While the webhook's chat is still answering a delivery, a new one gets 409; the sender retries.
