# @kriyabot/notify

Telling the user something while no browser tab is open: Web Push today.

| Import                           | Contents                                                                                                                                                                                                                                                                  | Kind      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/notify/push-messages` | `PushNotice` (title, body, url, tag), `approvalNotice(bot, action, cardId, reminder)`, `backgroundNotice(bot, source, reply)` (a routine, webhook, check-in or bot-to-bot reply nobody watched), `roomNotice(room, replies)` (a room round nobody watched), `TEST_NOTICE` | pure      |
| `@kriyabot/notify/web-push`      | `sendPush(vapid, subscription, notice)` → `sent` / `gone` / `failed` (RFC 8291 `aes128gcm`, RFC 8292 VAPID), `Vapid`, `BrowserSubscription`                                                                                                                               | effectful |

`@kriyabot/notify/outbox` exports `enqueueNotice`, `claimNotices`, `finishNotice`, `pruneNotices`, `NoticeDelivery`, and `DELIVERY_ATTEMPTS`. This effectful store persists logical events and per-endpoint deliveries in UserHub SQLite. `PushNotice` is also a runtime schema; each notice carries a stable `eventId` distinct from its browser replacement `tag`.

- Initial approval and four-hour reminder have distinct event IDs. Background events use bot/thread/turn; rooms use room/client-message ID. Tests use fresh IDs.
- A transaction records candidate + endpoints before network I/O. App-open/no-subscriptions decisions are persisted, not reported as delivery. Claims have 60-second leases, at most three attempts; successful endpoints do not retry. Hub's minute tick recovers pending work. Delivery rechecks card/commitment state and app presence. Push requests time out after 20 seconds.
- Update TTL remains two minutes, approvals one day. Dedupe identities are retained for 60 days. A crash after push acceptance but before acknowledgement can still repeat a visible notification; tags mitigate this, not an exactly-once guarantee.
- No fuzzy/cross-provider semantic dedupe yet: unrelated events are never collapsed by message wording or URL.
- Regression tests: `bun test tests/notifications.test.ts`.

- Keys: `VAPID_PUBLIC_KEY` (base64url raw P-256 point, also given to browsers) and `VAPID_PRIVATE_KEY` (base64url `d`) are Worker secrets; the subject is `mailto:` + `OWNER_EMAIL`.
- `gone` (404/410) means the browser unsubscribed; the caller deletes the subscription.
- Notices carry a `tag`, so a reminder replaces the first notice for the same card instead of stacking.
