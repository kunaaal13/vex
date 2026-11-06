# @kriyabot/vault

Sealing for every user secret: API keys now, bot secrets and CLI login snapshots later. WebCrypto only, so it runs in Workers and Durable Objects.

| Import                     | Contents                                                                                                                  | Kind                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `@kriyabot/vault/user-key` | `deriveUserKey(masterKey, userId)`: HKDF-SHA256 over the base64 `MASTER_KEY`, salt = userId, AES-GCM-256, not extractable | effectful (WebCrypto) |
| `@kriyabot/vault/sealing`  | `seal(key, plaintext, context)`, `open(key, sealed, context)`, `Sealed`                                                   | effectful (WebCrypto) |

- Every `seal` uses a fresh 12-byte nonce. `context` is bound as associated data (for example `api_keys:anthropic`), so a sealed value only opens in the row it was written for.
- One key per user: a leaked row from one user cannot be opened with another user's key.
- Rotating `MASTER_KEY` makes every stored secret unreadable. There is no re-sealing migration yet.
