# @kriyabot/engines

The engines a bot can run on, and the drivers that run a turn on them. The CLI driver (sandbox runner) arrives in phase 3.

| Import                         | Contents                                                                                                          | Kind      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/engines/catalog`    | `EngineProfile`, `WORKERS_AI`, `ENGINES`, `DEFAULT_ENGINE`, `engineById(id)`                                      | data      |
| `@kriyabot/engines/engine`     | `EngineRequest` (model, `TurnInput`, signal, gateway metadata), `EngineDeps` (`ai`, `gatewayId`), `EngineStream`  | types     |
| `@kriyabot/engines/workers-ai` | `streamWorkersAi(deps, request)`: AI SDK `streamText` on Workers AI through AI Gateway, mapped to `EngineEvent`s  | effectful |
| `@kriyabot/engines/run-engine` | `runEngine(profile, deps, request)`: picks the driver by `profile.protocol` (`acp` yields an error until phase 3) | effectful |

- Engines are data rows. A new bot gets `DEFAULT_ENGINE` and its `defaultModel` (`@cf/openai/gpt-oss-120b` on Workers AI) unless it asks for another model.
- Phase 3 moves these rows into UserHub's `engine_profiles` table (`docs/architecture.md` §4).
- Streams end with exactly one `done` or `error`. The `finish` part becomes `usage` then `done`.
- `AI_GATEWAY_ID` is `default`, the gateway Cloudflare creates automatically. A named gateway must be created in the dashboard first, or every call fails with `2001: Please configure AI Gateway`.
