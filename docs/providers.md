# Providers

Every provider Vex can send a user's own key to, and the exact URL it goes to. The rows are data in [presets](../packages/core/src/engines/presets.ts); this page is the reading of them, so change a row there and update its line here.

A preset pins its base URL. Nothing fetches a provider list from a catalog and then dials whatever it says, so a vendor's own catalog change can never move a stored key to a different host. Every request also refuses redirects, and the custom endpoint's key is sealed beside its URL, so it has nowhere else to go.

## What "checked" means here

- **endpoint answered**: on 2026-11-18 the pinned URL answered live requests from this project. An unauthenticated `GET baseUrl + modelsPath` answered `401` or `403` for every host here (OpenRouter answers its model list to anyone, and Google answers `403` for the missing key). An unauthenticated `POST <base>/chat/completions` then answered `401` (or `400`/`404` naming the model) for each of the eight added providers, which is the turn's own path. That proves the host and both paths are real. It does **not** prove a chat completion: no key was available, so no turn ran.
- **documented**: read from the provider's own documentation and never called. Vex offers these only where the shape is the OpenAI chat API and the address is well known.

No provider in this table is proven end to end. Say "usably declared" rather than "working" until a turn has run on it.

| Provider   | Engine id    | Pinned base URL                                    | Models listed at   | Routed             | Checked           |
| ---------- | ------------ | -------------------------------------------------- | ------------------ | ------------------ | ----------------- |
| Anthropic  | `anthropic`  | `https://api.anthropic.com/v1`                     | `/models`          | AI Gateway         | endpoint answered |
| OpenAI     | `openai`     | `https://api.openai.com/v1`                        | `/models`          | AI Gateway         | endpoint answered |
| Google AI  | `google`     | `https://generativelanguage.googleapis.com/v1beta` | `/models`          | AI Gateway         | endpoint answered |
| OpenRouter | `openrouter` | `https://openrouter.ai/api/v1`                     | `/models` (public) | AI Gateway         | endpoint answered |
| Groq       | `groq`       | `https://api.groq.com/openai/v1`                   | `/models`          | AI Gateway         | endpoint answered |
| xAI        | `xai`        | `https://api.x.ai/v1`                              | `/models`          | AI Gateway         | endpoint answered |
| DeepSeek   | `deepseek`   | `https://api.deepseek.com`                         | `/models`          | AI Gateway         | endpoint answered |
| Moonshot   | `moonshot`   | `https://api.moonshot.ai/v1`                       | `/models`          | direct from Worker | endpoint answered |
| Together   | `together`   | `https://api.together.xyz/v1`                      | `/models`          | direct from Worker | endpoint answered |
| Fireworks  | `fireworks`  | `https://api.fireworks.ai/inference/v1`            | `/models`          | direct from Worker | endpoint answered |
| Mistral    | `mistral`    | `https://api.mistral.ai/v1`                        | `/models`          | AI Gateway         | endpoint answered |
| Cerebras   | `cerebras`   | `https://api.cerebras.ai/v1`                       | `/models`          | AI Gateway         | endpoint answered |
| Ollama     | `ollama`     | `http://127.0.0.1:11434/v1`                        | `/models`          | not offered        | documented        |
| LM Studio  | `lmstudio`   | `http://127.0.0.1:1234/v1`                         | `/models`          | not offered        | documented        |

Each preset also names the model a bot starts on when it switches to that provider. Those ids were read from [models.dev](https://models.dev) on 2026-11-18 (one row per provider), not typed from memory; a provider may still name the same model differently on its own `/models`, which the picker then shows.

`Routed` is where a turn goes. AI Gateway knows a fixed set of hosts, so a provider it does not know is called by the Worker itself; either way the key is the user's and the URL is the one above.

## Ollama and LM Studio

Both presets exist and both are left out of the engine list. API engines run in the Worker, which cannot reach a loopback address on the user's machine, so offering them today would show an engine that fails on its first turn. The rows are kept because the address, the auth (none) and the model path are the whole decision, and a runner-side API engine path can use them unchanged. See the entry in [cross-cuttings](cross-cuttings.md).

## One custom endpoint

Settings → API keys → Custom endpoint takes a base URL, a model id and a key, and stores them as one sealed row per user. Three rules hold it in place:

- The URL must be `https`, or `http` on loopback. A userinfo, query or fragment is refused, because a key sits beside this value.
- The key is sent only to that URL: no preset path, no fallback provider, no AI Gateway in between, and a redirect is an error.
- Listing models and proving the key use `<baseUrl>/models` and nothing else.

## Checking a key

Saving a key asks the preset's own path for a model list and refuses the key when the provider answers `401` or `403`. A timeout, a redirect or a `5xx` says nothing about the key, so the key is stored and the first turn reports the real problem. The same request is the model list, so a list that loads is a key that works.
