# Providers

## Vex service accounts

Use the Vex-owned service projects for production. Store hosted keys in Cloudflare Worker secrets. Local Workers use [WorkOS Staging](workos.md#local-setup), local storage, and separate test credentials in the [dev variable template](../apps/api/.dev.vars.example). Model keys and user-authorized connector tokens belong to the account that added them.

Production checks on 2026-11-22:

| Service and owner                                        | Production access                                                                                                            | Verified                                                                                                                                                                                    |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare, Vex account                                  | `vex-api` and `vex-site` Workers, `vex-core` and `vex-waitlist` D1, `BLOBS` R2, `OAUTH_KV` KV                                | The waitlist and app hosts answered. The core migrations were current. The blob bucket and OAuth namespace were present.                                                                    |
| WorkOS, Vex production app                               | `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_WEBHOOK_SECRET`                                      | Google sign-in returned to the installed app and opened an authenticated session. Webhook delivery was outside this check.                                                                  |
| Whop, Vex business                                       | `WHOP_API_KEY` with member and payment read access, `WHOP_PLAN_ID`, `WHOP_WORKOS_INVITER_ID` for the dedicated WorkOS issuer | The three bindings were present. Purchase and invitation issuance can be tested with the [local buyer fixture](../apps/api/tests/runtime/paid-buyer.ts).                                    |
| TypeSafe, Vex service key                                | `TYPESAFE_API_KEY` for hosted Jev features                                                                                   | The binding was present. A live inference call is pending.                                                                                                                                  |
| Composio, Vex managed project                            | `COMPOSIO_API_KEY` for per-user app sessions                                                                                 | The app catalog loaded and a Gmail Connect Link reached Google sign-in. Composio Instant remains off.                                                                                       |
| Treg, selected user workspace or dedicated Vex workspace | User OAuth spends the selected team's balance. `TREG_FUNDED_TOKEN` is reserved for a separate Vex organization key.          | User OAuth reached the team consent page. The hosted token was absent. The funded lookup and credit limit passed the [local Worker fixture](../apps/api/tests/runtime/connector-credit.ts). |
| InstaBox, Vex workspace                                  | `INSTABOX_API_KEY` with machine read, write, and delete access. `VEX_MANAGED_COMPUTERS_ENABLED` enables the customer flow.   | The binding and a scoped workspace key were present. The customer flow was off. A full VM lifecycle is pending.                                                                             |
| TinyFish and Exa, Vex service keys                       | `TINYFISH_API_KEY` for primary web search and `EXA_API_KEY` for fallback                                                     | Both bindings were present. Fallback and allowance passed the [local Worker fixture](../apps/api/tests/runtime/connections.ts).                                                             |
| PostHog, Vex analytics project                           | `POSTHOG_PROJECT_TOKEN`, `POSTHOG_IDENTITY_SECRET`, and optional `POSTHOG_REGION` and `POSTHOG_REPLAY_ENABLED`               | The two capture bindings were present. Event receipt was outside this check.                                                                                                                |
| Executor, user workspace                                 | Per-user OAuth to `mcp.executor.sh`                                                                                          | Public discovery and client registration returned a sign-in destination. A signed-in tool call is pending.                                                                                  |

To recheck a hosted key, use `wrangler secret list` for the target Worker and record the name only. Verify the provider account or feature separately. [The release workflow](../.github/workflows/release.yml) uses a production environment deploy credential. The [Worker smoke suite](../apps/api/tests/runtime/smoke.ts) uses local fixtures. PlanetScale is retired from the current app. The checked-in release workflow has no external end-to-end service step.

## Model connections

The [provider presets](../packages/core/src/engines/presets.ts) define the request URLs. The [Connections catalog](../packages/core/src/engines/connections.ts) defines the settings rows.

A preset pins its base URL. Nothing fetches a provider list from a catalog and then dials whatever it says, so a vendor's own catalog change can never move a stored key to a different host. The Worker sends each key-bearing request directly to the selected provider. It refuses redirects.

## What the screen offers

Settings → Models shows connected providers. **Add provider** opens a searchable directory grouped by how people buy access. The web app shows Coding plans, API keys, and a custom endpoint. The app also lists Plans, which sign in through the provider's own site.

- **Sign-ins**: an account already owned, signed in through the provider's own site.
- **Coding plans**: a plan already paid for that also hands over an API key.
- **API keys**: a key from a provider, a gateway or an app.
- **Custom**: a public HTTPS base URL, model ID and key for an OpenAI-compatible API.

Advanced shows TypeSafe in the API key directory. A connected TypeSafe key stays visible in Models.

Settings → Plugins lists the apps Vex reaches through Composio, under its own two sections ("Sign-in apps" and "Key apps"); [plugins](plugins.md) owns those rows.

A row offers one of three things, and never a fourth:

| State        | What the row offers                                             | Rows today                                                              |
| ------------ | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `key`        | Paste a key. It is sent to the preset's pinned host and nowhere | every preset below                                                      |
| `credential` | Add provider credentials, or sign in on Models                  | Claude, Codex, Cloudflare AI Gateway, TypeSafe                          |
| `declared`   | No control. The row says what it would take                     | SuperGrok, GitHub Copilot, Amazon Bedrock, Neon AI Gateway, Ramp Router |

A `declared` row has no `provider` at all, so there is nothing to paste and nothing to store. It renders the sentence in its `hint` and the status "Cannot connect yet". That is the honest shape for a provider whose sign-in Vex does not drive: it is listed, and it does not pretend.

## What "checked" means here

These are unauthenticated reachability checks run on 2026-11-18, not proofs that a provider works:

| Check                                  | Result                                                                                                                                                                                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET model catalog`, no key            | `401` for Anthropic, OpenAI, Groq, xAI, DeepSeek, Moonshot, Together, Baseten, Meta, Kimi Code, Morph, Z.ai coding; `403` for Google AI, Cerebras; `200` for OpenRouter, Vercel AI Gateway, NVIDIA, Ollama Cloud, OpenCode Go, whose lists are public          |
| `POST <base>/chat/completions`, no key | `401` for Groq, DeepSeek, Moonshot, Together, Mistral, Cerebras, Baseten, Meta, Kimi Code, Morph, Z.ai coding, Ollama Cloud; `400` for xAI, Vercel AI Gateway, OpenCode Go; `404` with `Model not found` for Fireworks; `410` for a retired model id on NVIDIA |

That proves the host and both paths exist and are the provider's own. It does not prove a chat completion, and no provider here has been run with a real key. Say "declared" rather than "working" until a turn has run on one.

- **endpoint answered**: both checks above answered, so the host and the two paths are real.
- **documented**: read from the provider's documentation and never called. Vex offers these only where the shape is the OpenAI chat API and the address is well known.

| Provider          | Engine id        | Sold as     | Pinned base URL                                    | Models listed at                   | Checked           |
| ----------------- | ---------------- | ----------- | -------------------------------------------------- | ---------------------------------- | ----------------- |
| Anthropic         | `anthropic`      | API key     | `https://api.anthropic.com/v1`                     | `/models?limit=100`                | endpoint answered |
| OpenAI            | `openai`         | API key     | `https://api.openai.com/v1`                        | `/models`                          | endpoint answered |
| Google AI         | `google`         | API key     | `https://generativelanguage.googleapis.com/v1beta` | `/models?pageSize=1000`            | endpoint answered |
| OpenRouter        | `openrouter`     | API key     | `https://openrouter.ai/api/v1`                     | `/models` (public)                 | endpoint answered |
| Groq              | `groq`           | API key     | `https://api.groq.com/openai/v1`                   | `/models`                          | endpoint answered |
| xAI               | `xai`            | API key     | `https://api.x.ai/v1`                              | `/models`                          | endpoint answered |
| DeepSeek          | `deepseek`       | API key     | `https://api.deepseek.com`                         | `/models`                          | endpoint answered |
| Moonshot          | `moonshot`       | API key     | `https://api.moonshot.ai/v1`                       | `/models`                          | endpoint answered |
| Together          | `together`       | API key     | `https://api.together.xyz/v1`                      | `/models`                          | endpoint answered |
| Fireworks         | `fireworks`      | API key     | `https://api.fireworks.ai/inference/v1`            | `/models`                          | endpoint answered |
| Mistral           | `mistral`        | API key     | `https://api.mistral.ai/v1`                        | `/models`                          | endpoint answered |
| Cerebras          | `cerebras`       | API key     | `https://api.cerebras.ai/v1`                       | `/models`                          | endpoint answered |
| Baseten           | `baseten`        | API key     | `https://inference.baseten.co/v1`                  | `/models`                          | endpoint answered |
| Meta Model API    | `meta`           | API key     | `https://api.meta.ai/v1`                           | `/models`                          | endpoint answered |
| NVIDIA            | `nvidia`         | API key     | `https://integrate.api.nvidia.com/v1`              | `/models` (public)                 | endpoint answered |
| Vercel AI Gateway | `vercel-gateway` | API key     | `https://ai-gateway.vercel.sh/v1`                  | `/models` (public)                 | endpoint answered |
| Kimi Code         | `kimi-code`      | Coding plan | `https://api.kimi.ai/coding/v1`                    | `/models`                          | endpoint answered |
| Morph Ultra       | `morph`          | Coding plan | `https://api.morphllm.com/v1`                      | `/models`                          | endpoint answered |
| Ollama Cloud      | `ollama-cloud`   | Coding plan | `https://ollama.com/v1`                            | `/models` (public)                 | endpoint answered |
| OpenCode Go       | `opencode-go`    | Coding plan | `https://opencode.ai/inference/go/openai/v1`       | `/inference/go/v1/models` (public) | endpoint answered |
| OpenCode Zen      | `opencode-zen`   | API key     | `https://opencode.ai/inference/openai/v1`          | `/inference/v1/models` (public)    | documented        |
| GLM Coding Plan   | `zai`            | Coding plan | `https://api.z.ai/api/coding/paas/v4`              | `/models`                          | endpoint answered |
| Ollama            | `ollama`         | API key     | `http://127.0.0.1:11434/v1`                        | `/models`                          | documented        |
| LM Studio         | `lmstudio`       | API key     | `http://127.0.0.1:1234/v1`                         | `/models`                          | documented        |

Each preset also names the model a bot starts on when it switches to that provider. Those ids were read from [models.dev](https://models.dev) on 2026-11-18 (one row per provider) or from the provider's own public list, not typed from memory; a provider may still name the same model differently on its own `/models`, which the picker then shows.

## Not offered, and why

These are on the screen as `declared` rows rather than presets, because a preset needs one pinned URL and one bearer key:

- **Amazon Bedrock** signs requests with AWS credentials, and Vex sends bearer keys only, so there is no field to fill.
- **Neon AI Gateway** and **Ramp Router**: Vex has reached no address for either, so there is nothing to pin.
- **SuperGrok** and **GitHub Copilot** are subscriptions with no sign-in Vex drives. An xAI API key covers the first one today; nothing covers a Copilot seat.

## Keys that cannot be proved at save

A preset with a public catalog needs a separate path to validate its key. Some providers have no documented check for a key alone.

- OpenRouter checks `/key`. Vercel AI Gateway checks `/credits` and allows a save when that check fails because dedicated Token Pass keys can be scoped to inference.
- NVIDIA, Ollama Cloud, OpenCode Go and OpenCode Zen publish no such path, so a key saved there is stored unproved and the first turn reports the real problem.

## OpenCode, Vercel and Cloudflare

OpenCode Go and OpenCode Zen use separate credential slots and URLs. Both use the [Console Chat Completions endpoint](https://opencode.ai/docs/console/harnesses/), which translates the supported text APIs. Go sends a stable opaque conversation ID and identifies the client as Vex. Use Go for coding agents. Zen uses pay-as-you-go and lists paid models with tool support.

Vercel AI Gateway accepts a standard Gateway key or a dedicated Token Pass key. Requests for featured models use available Token Pass credit. A standard key can continue on the team's Gateway balance after Token Pass credit runs out. A dedicated Token Pass key stops until the next billing period. [Vercel Token Pass](https://vercel.com/docs/ai-gateway/token-pass)

Cloudflare AI Gateway uses its own credential slot. Enter your Cloudflare account ID, gateway ID, model ID and a Cloudflare API token for that account with Workers AI Read permission. Third-party models use Unified Billing and require Cloudflare credits. The Worker sends the token as a bearer credential to `https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions` and selects the gateway with `cf-aig-gateway-id`. The picker uses the saved model. Saving makes no inference request. [Cloudflare AI Gateway REST API](https://developers.cloudflare.com/ai-gateway/usage/rest-api/)

## Ollama and LM Studio

Both presets exist and both are left out of the engine list and off the Connections screen. API engines run in the Worker, which cannot reach a loopback address on the user's machine, so offering them today would show an engine that fails on its first turn. The rows are kept because the address, the auth (none) and the model path are the whole decision, and a runner-side API engine path can use them unchanged. Ollama Cloud is the hosted service and is a normal preset above. See the entry in [cross-cuttings](cross-cuttings.md).

## One custom endpoint

Settings → Models → Add provider → Custom endpoint takes a base URL, a model id and a key, and stores them in one row per user and seals the key.

- The URL must be `https`. A userinfo, query or fragment is refused, because a key sits beside this value.
- The application rejects private address literals and local hostnames and checks the URL again before it sends a request. The Worker's [strictly public fetch mode](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public) routes requests through the public internet, including requests to its own zone.
- The URL and sealed key travel together. A fallback uses its own provider's credential. The Worker refuses redirects.
- Discovery and the save check use `<baseUrl>/models`. The Worker limits the discovery response before parsing it. The picker keeps the saved model if discovery fails and drops IDs that contain the key.

A server on the user's own machine needs [runner-side API support](cross-cuttings.md).

## Saving a key

When a provider has a key-check path, saving sends a GET request there. A `401` rejects the key when that path proves inference access. A scope error, outage, timeout or redirect lets the save proceed. The first turn then reports provider errors.
