# Provider vault

This standalone Worker seals provider keys and enforces use grants in per-account SQLite Durable Objects. The current operation is a bounded, tool-free OpenCode Go review. The Worker is ready for local verification. Activation needs a separate controller and deliberate deployment.

## Trust and bindings

Keep deploy authority, the controller session, and the vault's seal key outside the public application's trust domain. The vault exposes named service entrypoints. Its configuration disables public and preview routes.

Provision the Worker with three separately generated vault secrets.

- `VAULT_SEAL_KEY` is 32 random bytes in standard base64. It seals provider keys in the vault alone.
- `VAULT_CONTROL_TOKEN` is 32 random bytes in unpadded base64url. The independent controller uses it to enroll or remove keys and issue or revoke grants.
- `VAULT_INFERENCE_TOKEN` is a different 32-byte unpadded base64url token. The application and vault share it for inference.

The controller binds `VaultControl` and sends its bearer token. Each request carries the canonical Vex account ID in `X-Vex-Account`. The controller must authenticate the user and verify that ID before using its service binding.

For separate Cloudflare accounts, set `VAULT_INFERENCE_ORIGIN` to the vault's exact HTTPS origin and add its route in the vault account. The default entrypoint then accepts only `POST /v1/review` on that origin with a valid inference token and grant. Key and grant management stay on the controller's service binding. In a local fixture, bind `VaultInference` directly.

| Entrypoint       | Request                       | Body or extra header                                                 |
| ---------------- | ----------------------------- | -------------------------------------------------------------------- |
| `VaultControl`   | `PUT /v1/keys/opencode-go`    | `{ key }`                                                            |
| `VaultControl`   | `DELETE /v1/keys/opencode-go` |                                                                      |
| `VaultControl`   | `POST /v1/grants`             | `{ provider: "opencode-go", operation: "review", uses, ttlSeconds }` |
| `VaultControl`   | `DELETE /v1/grants/:id`       |                                                                      |
| `VaultInference` | `POST /v1/review`             | `{ system, prompt }` and `X-Vex-Vault-Grant`                         |

Grant creation returns `{ id, token, expiresAt }` once. Grants allow one to nine requests and last at most fifteen minutes. The vault spends a use before sending a request, including requests where the provider fails or redirects. Key replacement removes earlier grants. Revocation prevents further requests and may leave an already dispatched provider call in flight.

Successful inference returns `{ text }`. The vault pins the OpenCode Go hostname, path and model, redacts the key from returned text, and exposes generic errors. WorkOS user authentication and existing Vex provider keys remain in their current paths until a separate integration moves them.

## Verify locally

Run `bun --no-env-file run --filter @vex/vault test`. The Workerd fixture uses separate caller Workers, synthetic tokens, and a fake upstream provider. It exercises account isolation, concurrent budgets, provider redirects, expiry, revocation, key replacement, and persistence.
