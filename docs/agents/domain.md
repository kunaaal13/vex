# Domain docs

Read when a skill asks for a glossary, ADR, domain model or decision record. Use the existing homes rather than creating parallel documents:

- [Root README](../../README.md): product concepts and shared vocabulary needed to understand Vex.
- [Constraints](../constraints.md): settled technical decisions, hard-to-reverse boundaries and their rationale.
- [Architecture](../architecture.md): current ownership and source routing, not a second implementation inventory.
- [Cross-cuttings](../cross-cuttings.md): proposals, unresolved decisions and deferred work. Keep intentions distinct from current behavior.
- [Interface](../interface.md): product-specific visual, interaction, accessibility, motion and brand decisions; code owns exact tokens and timings.

Update the relevant home in place when a term or decision is resolved. Do not create `GLOSSARY.md` or `docs/adr/` unless the user explicitly chooses a new documentation home; keep each meaning in one authoritative place.
