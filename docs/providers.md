# Providers

Every provider Vex can send a user's own key to, and the exact URL it goes to. The rows are data in [presets](../packages/core/src/engines/presets.ts) and the screen's sections are data in [connections](../packages/core/src/engines/connections.ts); this page is the reading of them, so change a row there and update its line here.

A preset pins its base URL. Nothing fetches a provider list from a catalog and then dials whatever it says, so a vendor's own catalog change can never move a stored key to a different host. A key-bearing turn is one request from the Worker to that URL: the user's key goes straight to the provider, with no gateway in between, and a redirect is refused rather than followed.

## What the screen offers

Settings → Connections groups providers by how people buy them. The web app shows Coding plans, API keys, and Custom. The shared app also lists Subscriptions where provider sign-in is available.

- **Subscriptions**: a plan already paid for, signed in through the provider's own account.
- **Coding plans**: a plan already paid for that also hands over an API key.
- **API keys**: a key from a provider or a gateway, billed by use.
- **Custom**: any https base URL, model id and key.

Advanced shows the TypeSafe row in API keys.

A row offers one of three things, and never a fourth:

| State        | What the row offers                                              | Rows today                                                               |
| ------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `key`        | Paste a key. It is sent to the preset's pinned host and nowhere  | every preset below                                                       |
| `credential` | Paste the token a sign-in produces, or sign in on Models & Plans | Claude, Codex, TypeSafe                                                  |
| `declared`   | No control. The row says what it would take                      | SuperGrok, GitHub Copilot, Amazon Bedrock, both AI Gateways, Ramp Router |

A `declared` row has no `provider` at all, so there is nothing to paste and nothing to store. It renders the sentence in its `hint` and the status "Cannot connect yet". That is the honest shape for a provider whose sign-in Vex does not drive: it is listed, and it does not pretend.

## What "checked" means here

These are unauthenticated reachability checks run on 2026-11-18, not proofs that a provider works:

| Check                                  | Result                                                                                                                                                                                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET baseUrl + modelsPath`, no key     | `401` for Anthropic, OpenAI, Groq, xAI, DeepSeek, Moonshot, Together, Baseten, Meta, Kimi Code, Morph, Z.ai coding; `403` for Google AI, Cerebras; `200` for OpenRouter, Vercel AI Gateway, NVIDIA, Ollama Cloud, OpenCode Go, whose lists are public          |
| `POST <base>/chat/completions`, no key | `401` for Groq, DeepSeek, Moonshot, Together, Mistral, Cerebras, Baseten, Meta, Kimi Code, Morph, Z.ai coding, Ollama Cloud; `400` for xAI, Vercel AI Gateway, OpenCode Go; `404` with `Model not found` for Fireworks; `410` for a retired model id on NVIDIA |

That proves the host and both paths exist and are the provider's own. It does not prove a chat completion, and no provider here has been run with a real key. Say "declared" rather than "working" until a turn has run on one.

- **endpoint answered**: both checks above answered, so the host and the two paths are real.
- **documented**: read from the provider's documentation and never called. Vex offers these only where the shape is the OpenAI chat API and the address is well known.

| Provider          | Engine id        | Sold as     | Pinned base URL                                    | Models listed at   | Checked           |
| ----------------- | ---------------- | ----------- | -------------------------------------------------- | ------------------ | ----------------- |
| Anthropic         | `anthropic`      | API key     | `https://api.anthropic.com/v1`                     | `/models`          | endpoint answered |
| OpenAI            | `openai`         | API key     | `https://api.openai.com/v1`                        | `/models`          | endpoint answered |
| Google AI         | `google`         | API key     | `https://generativelanguage.googleapis.com/v1beta` | `/models`          | endpoint answered |
| OpenRouter        | `openrouter`     | API key     | `https://openrouter.ai/api/v1`                     | `/models` (public) | endpoint answered |
| Groq              | `groq`           | API key     | `https://api.groq.com/openai/v1`                   | `/models`          | endpoint answered |
| xAI               | `xai`            | API key     | `https://api.x.ai/v1`                              | `/models`          | endpoint answered |
| DeepSeek          | `deepseek`       | API key     | `https://api.deepseek.com`                         | `/models`          | endpoint answered |
| Moonshot          | `moonshot`       | API key     | `https://api.moonshot.ai/v1`                       | `/models`          | endpoint answered |
| Together          | `together`       | API key     | `https://api.together.xyz/v1`                      | `/models`          | endpoint answered |
| Fireworks         | `fireworks`      | API key     | `https://api.fireworks.ai/inference/v1`            | `/models`          | endpoint answered |
| Mistral           | `mistral`        | API key     | `https://api.mistral.ai/v1`                        | `/models`          | endpoint answered |
| Cerebras          | `cerebras`       | API key     | `https://api.cerebras.ai/v1`                       | `/models`          | endpoint answered |
| Baseten           | `baseten`        | API key     | `https://inference.baseten.co/v1`                  | `/models`          | endpoint answered |
| Meta Model API    | `meta`           | API key     | `https://api.meta.ai/v1`                           | `/models`          | endpoint answered |
| NVIDIA            | `nvidia`         | API key     | `https://integrate.api.nvidia.com/v1`              | `/models` (public) | endpoint answered |
| Vercel AI Gateway | `vercel-gateway` | API key     | `https://ai-gateway.vercel.sh/v1`                  | `/models` (public) | endpoint answered |
| Kimi Code         | `kimi-code`      | Coding plan | `https://api.kimi.ai/coding/v1`                    | `/models`          | endpoint answered |
| Morph Ultra       | `morph`          | Coding plan | `https://api.morphllm.com/v1`                      | `/models`          | endpoint answered |
| Ollama Cloud      | `ollama-cloud`   | Coding plan | `https://ollama.com/v1`                            | `/models` (public) | endpoint answered |
| OpenCode Go       | `opencode-go`    | Coding plan | `https://opencode.ai/inference/go/openai/v1`       | `/models` (public) | endpoint answered |
| GLM Coding Plan   | `zai`            | Coding plan | `https://api.z.ai/api/coding/paas/v4`              | `/models`          | endpoint answered |
| Ollama            | `ollama`         | API key     | `http://127.0.0.1:11434/v1`                        | `/models`          | documented        |
| LM Studio         | `lmstudio`       | API key     | `http://127.0.0.1:1234/v1`                         | `/models`          | documented        |

Each preset also names the model a bot starts on when it switches to that provider. Those ids were read from [models.dev](https://models.dev) on 2026-11-18 (one row per provider) or from the provider's own public list, not typed from memory; a provider may still name the same model differently on its own `/models`, which the picker then shows.

## Not offered, and why

These are on the screen as `declared` rows rather than presets, because a preset needs one pinned URL and one bearer key:

- **Amazon Bedrock** signs requests with AWS credentials, and Vex sends bearer keys only, so there is no field to fill.
- **Cloudflare AI Gateway** puts the account id and gateway name in the URL, so no single address can be pinned for everybody.
- **Neon AI Gateway** and **Ramp Router**: Vex has reached no address for either, so there is nothing to pin.
- **SuperGrok** and **GitHub Copilot** are subscriptions with no sign-in Vex drives. An xAI API key covers the first one today; nothing covers a Copilot seat.

## Keys that cannot be proved at save

Saving a key asks the provider's own path and refuses only on a `401`. A preset whose model list is public needs a different path for that, and three of them have none that answers for a key alone:

- OpenRouter: `/key`. Vercel AI Gateway: `/credits`.
- NVIDIA, Ollama Cloud and OpenCode Go publish no such path, so a key saved there is stored unproved and the first turn reports the real problem.

## Ollama and LM Studio

Both presets exist and both are left out of the engine list and off the Connections screen. API engines run in the Worker, which cannot reach a loopback address on the user's machine, so offering them today would show an engine that fails on its first turn. The rows are kept because the address, the auth (none) and the model path are the whole decision, and a runner-side API engine path can use them unchanged. Ollama Cloud is the hosted service and is a normal preset above. See the entry in [cross-cuttings](cross-cuttings.md).

## One custom endpoint

Settings → Connections → Custom takes a base URL, a model id and a key, and stores them as one sealed row per user. Three rules hold it in place:

- The URL must be `https`. A userinfo, query or fragment is refused, because a key sits beside this value.
- The host must be on the open internet. A loopback, private, link-local or otherwise reserved address is refused, in every spelling a URL parser accepts, and so is an internal name (`localhost`, `.local`, `.internal`, `.home.arpa`, a bare single-label host): the Worker following such a URL is a request into our own network, not to a provider.
- The key is sealed with the URL and handed out only with it: it is sent to that URL alone, never to a preset path, never to another provider as fallback, and a redirect is an error.
- Listing models and proving the key use `<baseUrl>/models` and nothing else.

The URL is the account owner's own choice: any public https host they name, which is the feature. A server on their own machine is a case for the runner path in [cross-cuttings](cross-cuttings.md), not for a Worker fetch, so it is refused here rather than offered and then failing.

## Saving a key

Saving asks the preset's own path for its model list and refuses the key when the provider answers `401`. A `403`, a `5xx`, a timeout or a redirect says nothing certain about the key (a key may be scoped to inference and not to listing), so those store the key and the first turn reports the real problem. The save check is therefore best effort: it catches a plainly wrong key, not a scoped one.
