# @kriyabot/engines

The engines a bot can run on, the models each offers, and the driver that runs a turn. The CLI driver (sandbox runner) arrives in phase 3.

| Import                             | Contents                                                                                                                                                                           | Kind      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/engines/catalog`        | `EngineProfile` (`keyProvider`, `vendor`, `defaultModel`), `ENGINES` (Workers AI, Anthropic, OpenAI, Google AI, OpenRouter), `DEFAULT_ENGINE`, `engineById`                        | data      |
| `@kriyabot/engines/engine`         | `EngineRequest` (model, `TurnInput`, `apiKey`, signal, gateway metadata, `tools`, `runTool`), `ToolCallRequest`, `ToolCallOutcome`, `EngineDeps`, `EngineStream`, `MAX_STEPS` (40) | types     |
| `@kriyabot/engines/api-models`     | `languageModelFor(profile, deps, request)`: the AI SDK model via `createAI` (agents SDK); vendor models use the user's key with `vendorKey: "request"`                             | effectful |
| `@kriyabot/engines/ai-sdk`         | `streamAiSdk(profile, deps, request)`: `streamText` mapped to `EngineEvent`s                                                                                                       | effectful |
| `@kriyabot/engines/run-engine`     | `runEngine(profile, deps, request)`: picks the driver by `profile.protocol` (`acp` yields an error until phase 3)                                                                  | effectful |
| `@kriyabot/engines/model-catalogs` | `workersAiModels`, `anthropicModels`, `openAiModels`, `googleModels`, `openRouterModels`: provider list responses → chat `ModelInfo[]`                                             | pure      |
| `@kriyabot/engines/model-lists`    | `listModels(profile, { ai }, apiKey)`: asks the provider for its models right now                                                                                                  | effectful |

- Every call goes through AI Gateway (`AI_GATEWAY_ID`, `default` is auto-created). Vendor calls forward the user's own key, so they bill to the user's provider account.
- Model pickers use live lists: Workers AI from the AI binding's catalog, Anthropic, OpenAI and Google from their `/models` endpoints with the user's key, OpenRouter from its public list. The hub caches each list for 10 minutes and drops it when that provider's key changes.
- `defaultModel` is only the starting choice when an engine is picked; the live list is the source of truth.
- Streams end with exactly one `done` or `error`. The `finish` part becomes `usage` then `done`.
- Tools: the driver wraps each `ToolDef` as an AI SDK `dynamicTool` whose `execute` calls `runTool`. The caller (BotAgent) logs, gates and runs the call; the driver never emits tool events itself.
