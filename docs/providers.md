# Providers

Every provider Vex can send a user's own key to, and the exact URL it goes to. The rows are data in [presets](../packages/core/src/engines/presets.ts); this page is the reading of them, so change a row there and update its line here.

A preset pins its base URL. Nothing fetches a provider list from a catalog and then dials whatever it says, so a vendor's own catalog change can never move a stored key to a different host. A key-bearing turn is one request from the Worker to that URL: the user's key goes straight to the provider, with no gateway in between, and a redirect is refused rather than followed.

## What "checked" means here

These are unauthenticated reachability checks run on 2026-11-18, not proofs that a provider works:

| Check                                  | Result                                                                                                                                                                        |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET baseUrl + modelsPath`, no key     | `401` for Anthropic, OpenAI, Groq, xAI, DeepSeek, Moonshot, Together, Mistral, Cerebras; `403` for Google AI (the key is missing); `200` for OpenRouter, whose list is public |
| `POST <base>/chat/completions`, no key | `401` for Groq, DeepSeek, Moonshot, Together, Mistral, Cerebras; `400` for xAI; `404` with `Model not found` for Fireworks                                                    |

That proves the host and both paths exist and are the provider's own. It does not prove a chat completion, and no provider here has been run with a real key. Say "declared" rather than "working" until a turn has run on one.

- **endpoint answered**: both checks above answered, so the host and the two paths are real.
- **documented**: read from the provider's documentation and never called. Vex offers these only where the shape is the OpenAI chat API and the address is well known.

| Provider   | Engine id    | Pinned base URL                                    | Models listed at   | Checked           |
| ---------- | ------------ | -------------------------------------------------- | ------------------ | ----------------- |
| Anthropic  | `anthropic`  | `https://api.anthropic.com/v1`                     | `/models`          | endpoint answered |
| OpenAI     | `openai`     | `https://api.openai.com/v1`                        | `/models`          | endpoint answered |
| Google AI  | `google`     | `https://generativelanguage.googleapis.com/v1beta` | `/models`          | endpoint answered |
| OpenRouter | `openrouter` | `https://openrouter.ai/api/v1`                     | `/models` (public) | endpoint answered |
| Groq       | `groq`       | `https://api.groq.com/openai/v1`                   | `/models`          | endpoint answered |
| xAI        | `xai`        | `https://api.x.ai/v1`                              | `/models`          | endpoint answered |
| DeepSeek   | `deepseek`   | `https://api.deepseek.com`                         | `/models`          | endpoint answered |
| Moonshot   | `moonshot`   | `https://api.moonshot.ai/v1`                       | `/models`          | endpoint answered |
| Together   | `together`   | `https://api.together.xyz/v1`                      | `/models`          | endpoint answered |
| Fireworks  | `fireworks`  | `https://api.fireworks.ai/inference/v1`            | `/models`          | endpoint answered |
| Mistral    | `mistral`    | `https://api.mistral.ai/v1`                        | `/models`          | endpoint answered |
| Cerebras   | `cerebras`   | `https://api.cerebras.ai/v1`                       | `/models`          | endpoint answered |
| Ollama     | `ollama`     | `http://127.0.0.1:11434/v1`                        | `/models`          | documented        |
| LM Studio  | `lmstudio`   | `http://127.0.0.1:1234/v1`                         | `/models`          | documented        |

Each preset also names the model a bot starts on when it switches to that provider. Those ids were read from [models.dev](https://models.dev) on 2026-11-18 (one row per provider), not typed from memory; a provider may still name the same model differently on its own `/models`, which the picker then shows.

## Ollama and LM Studio

Both presets exist and both are left out of the engine list. API engines run in the Worker, which cannot reach a loopback address on the user's machine, so offering them today would show an engine that fails on its first turn. The rows are kept because the address, the auth (none) and the model path are the whole decision, and a runner-side API engine path can use them unchanged. See the entry in [cross-cuttings](cross-cuttings.md).

## One custom endpoint

Settings → API keys → Custom endpoint takes a base URL, a model id and a key, and stores them as one sealed row per user. Three rules hold it in place:

- The URL must be `https`. A userinfo, query or fragment is refused, because a key sits beside this value.
- The host must be on the open internet. A loopback, private, link-local or otherwise reserved address is refused, in every spelling a URL parser accepts, and so is an internal name (`localhost`, `.local`, `.internal`, `.home.arpa`, a bare single-label host): the Worker following such a URL is a request into our own network, not to a provider.
- The key is sealed with the URL and handed out only with it: it is sent to that URL alone, never to a preset path, never to another provider as fallback, and a redirect is an error.
- Listing models and proving the key use `<baseUrl>/models` and nothing else.

The URL is the account owner's own choice: any public https host they name, which is the feature. A server on their own machine is a case for the runner path in [cross-cuttings](cross-cuttings.md), not for a Worker fetch, so it is refused here rather than offered and then failing.

## Saving a key

Saving asks the preset's own path for its model list and refuses the key when the provider answers `401`. A `403`, a `5xx`, a timeout or a redirect says nothing certain about the key (a key may be scoped to inference and not to listing), so those store the key and the first turn reports the real problem. The save check is therefore best effort: it catches a plainly wrong key, not a scoped one.
