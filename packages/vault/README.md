# @kriyabot/vault

Sealing for every user secret: API keys, CLI login snapshots, saved browser sign-ins, MCP OAuth tokens (`mcp_tokens:<serverId>`, via `@kriyabot/tools/mcp-oauth-provider`) and bot secrets (BotAgent `secrets`, context `bot_secrets:<botId>:<name>`). WebCrypto only, so it runs in Workers and Durable Objects.

| Import                     | Contents                                                                                                                                                       | Kind                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `@kriyabot/vault/user-key` | `deriveUserKey(masterKey, userId)`: HKDF-SHA256 over the base64 `MASTER_KEY`, salt = userId, AES-GCM-256, not extractable                                      | effectful (WebCrypto) |
| `@kriyabot/vault/sealing`  | `seal(key, plaintext, context)`, `open(key, sealed, context)`, `openWithAny(keys, sealed, context)` (current key first; reports which key opened it), `Sealed` | effectful (WebCrypto) |

- Every `seal` uses a fresh 12-byte nonce. `context` is bound as associated data (for example `api_keys:anthropic`), so a sealed value only opens in the row it was written for.
- One key per user: a leaked row from one user cannot be opened with another user's key.
- Rotating `MASTER_KEY`: set the old value as `MASTER_KEY_PREVIOUS` and the new one as `MASTER_KEY`. Each UserHub re-seals its secrets with the new key when it starts and whenever it opens one; a BotAgent re-seals a bot secret whenever `secret_fetch` opens it. Remove `MASTER_KEY_PREVIOUS` once every user has been active (or after visiting every hub).
