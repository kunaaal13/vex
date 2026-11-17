# @vex/templates

Bot templates: installable bots as data, built in or published by users of the same instance. A template carries what a bot is (role, look, engine, skills' text, required MCP servers, routines, starter prompts), never what it has gathered (memory, chats, webhook secrets, keys, tokens). Design: [Runtime and ownership](../../../docs/architecture.md#runtime-and-ownership).

| Import                                  | Contents                                                                                                                                                                                                                                                                                   | Kind      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@vex/core/templates/template-schema`   | `BotTemplate`, `TemplateRoutine`, `TemplateSkillMd`, `TemplateCategory` / `TEMPLATE_CATEGORIES`, `TemplateId`, `TemplateServer`, `TemplateListing` (what the gallery gets), `InstallTemplateInput`, `InstallTemplateResult`, `PublishTemplateInput`, `TemplateIdInput`, `BotTemplateInput` | schema    |
| `@vex/core/templates/builtin-templates` | `BUILTIN_TEMPLATES` (14 rows), `builtinTemplate(id)`                                                                                                                                                                                                                                       | data      |
| `@vex/core/templates/template-snapshot` | `snapshotTemplate` (a bot → template, dropping custom servers and watches), `toListing`, `templateServers` (directory ids → entries marked connected), `templateSkillDocs`, `PUBLISHED_PREFIX`                                                                                             | pure      |
| `@vex/server/templates/template-store`  | D1 `bot_templates`: `listPublishedTemplates`, `publishedTemplate`, `templateOfBot`, `savePublishedTemplate` (insert or update per creator and bot), `unpublishTemplate` (creator only), `creatorName`, `PublishedTemplate`                                                                 | effectful |

- Built-in templates use the user's usual engine and model (what most of their bots use), else a signed-in plan or key, else Workers AI. The gallery never shows an engine.
- Routines from a template are created paused; the user turns them on in the bot's settings.
- Skills are matched by name on install: a library skill with the same name is reused, never overwritten.
- Required MCP servers are curated directory ids (`FEATURED_MCP_SERVERS`); the user's server named with that id counts as connected.
- Built-in roles give each assistant a clear job, sensible boundaries and a short set of starter prompts.
- Publishing copies the creator's own text verbatim (role, skills, routine prompts, tagline, description, starter prompts); nothing is rewritten.
