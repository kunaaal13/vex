# @kriyabot/engines

The engines a bot can run on. In phase 1 this is just the catalog; step 8 adds the API driver, and phase 3 the CLI driver.

| Import                      | Contents                                                                     | Kind |
| --------------------------- | ---------------------------------------------------------------------------- | ---- |
| `@kriyabot/engines/catalog` | `EngineProfile`, `WORKERS_AI`, `ENGINES`, `DEFAULT_ENGINE`, `engineById(id)` | data |

- Engines are data rows. A new bot gets `DEFAULT_ENGINE` and its `defaultModel` (`@cf/openai/gpt-oss-120b` on Workers AI) unless it asks for another model.
- Phase 3 moves these rows into UserHub's `engine_profiles` table (`docs/architecture.md` §4).
