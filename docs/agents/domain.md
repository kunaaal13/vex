# Domain docs

Vex already keeps its shared language and its decisions in `design.md`:

- Domain vocabulary: the `Glossary` section of `design.md`. Terms include BotAgent, UserHub, thread, turn, event, projection, card, rule, routine, and checkpoint.
- Decisions and one-way doors: the `Decisions and deferred work` section of `design.md`.
- Runtime contracts and storage paths: `docs/architecture.md`.
- Small deferred follow-ups: `docs/cross-cuttings.md`.

There is no `GLOSSARY.md` and no `docs/adr/` directory. Skills that mention those paths should read the sections of `design.md` instead. When a term is resolved, update the `Glossary` section in `design.md` in place.

Only create a separate `GLOSSARY.md` or an ADR directory after an explicit decision to move content out of `design.md`. Do not keep the same vocabulary in two places.
