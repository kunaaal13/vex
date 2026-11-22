# Vault

Sealing for every user secret: API keys, CLI login snapshots, saved browser sign-ins, MCP OAuth tokens (`mcp_tokens:<serverId>`, via `@vex/server/connectors/mcp/oauth-provider`) and bot secrets (BotAgent `secrets`, context `bot_secrets:<botId>:<name>`). WebCrypto only, so it runs in Workers and Durable Objects.

| Import                       | Contents                                                                                                                                                                                                                                                                                                   | Kind                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `@vex/server/vault/user-key` | `deriveUserKey(masterKey, userId)`: HKDF-SHA256 over the base64 `MASTER_KEY`, salt = userId, AES-GCM-256, not extractable                                                                                                                                                                                  | effectful (WebCrypto) |
| `@vex/server/vault/sealing`  | `seal(key, plaintext, context)`, `open(key, sealed, context)`, `openWithAny(keys, sealed, context)` (current key first; reports which key opened it), `Sealed`                                                                                                                                             | effectful (WebCrypto) |
| `@vex/core/vault/redact`     | `SecretRedactor` (`text(text)`, `stream(key, chunk)` holding back a tail that could start a value, `flush(key)`, `add(values)`, `active`), `secretVariants(value)` (raw, JSON-escaped, URL-encoded, base64 forms), `credentialValues(text)` (the strings in a login file), `REDACTED`, `MIN_SECRET_LENGTH` | pure                  |

- Every `seal` uses a fresh 12-byte nonce. `context` is bound as associated data (for example `api_keys:anthropic`), so a sealed value only opens in the row it was written for.
- One key per user: a leaked row from one user cannot be opened with another user's key.

## Rotate the sealing key

1. Set the old value as `MASTER_KEY_PREVIOUS` and the new one as `MASTER_KEY`. New credentials use the current key. Existing credentials can still open with the previous key.
2. UserHub scans its stored credentials on startup during the rotation. A signed-in account can run the scan again with `POST /api/v1/account/credential-rotation`. The response contains counts for API and CLI credentials, browser profiles, the custom provider, native MCP grants, and SDK MCP tokens. The `mcpOAuthTokens` count also covers manually entered bearer tokens. `current` counts rows that opened with the current key, `resealed` counts completed writes, and `unverified` counts rows to check again. A scan also seals intact legacy SDK OAuth tokens stored in cleartext. It does not refresh tokens or contact providers.
3. Retry a scan with unverified rows. If a row still fails, reconnect or replace the affected credential in its settings. Scans preserve rows they cannot open. A response covers one account's UserHub at the time it ran. Accounts whose hubs have not started still need verification.
4. Check each bot separately with `POST /api/v1/bots/:botId/credential-rotation`. It returns counts for that bot's stored secrets. Retry after a concurrent change, and replace any secrets that still fail. Approved runner pairing requests in D1 use the current key directly and expire within ten minutes. Allow that window to pass or retry an interrupted pairing. Keep the previous key until every affected account and bot has been verified. Vex does not retire it automatically.

SDK connector configuration such as custom authorization headers and registered client metadata uses SDK storage outside these `MASTER_KEY` seals. Manage those credentials through connector settings and the provider.
