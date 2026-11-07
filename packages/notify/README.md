# @kriyabot/notify

Telling the user something while no browser tab is open: Web Push today.

| Import                           | Contents                                                                                                                                                                                                                                                                  | Kind      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/notify/push-messages` | `PushNotice` (title, body, url, tag), `approvalNotice(bot, action, cardId, reminder)`, `backgroundNotice(bot, source, reply)` (a routine, webhook, check-in or bot-to-bot reply nobody watched), `roomNotice(room, replies)` (a room round nobody watched), `TEST_NOTICE` | pure      |
| `@kriyabot/notify/web-push`      | `sendPush(vapid, subscription, notice)` → `sent` / `gone` / `failed` (RFC 8291 `aes128gcm`, RFC 8292 VAPID), `Vapid`, `BrowserSubscription`                                                                                                                               | effectful |

- Keys: `VAPID_PUBLIC_KEY` (base64url raw P-256 point, also given to browsers) and `VAPID_PRIVATE_KEY` (base64url `d`) are Worker secrets; the subject is `mailto:` + `OWNER_EMAIL`.
- `gone` (404/410) means the browser unsubscribed; the caller deletes the subscription.
- Notices carry a `tag`, so a reminder replaces the first notice for the same card instead of stacking.
