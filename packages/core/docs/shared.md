# Shared utilities

`src/utils` contains runtime-independent helpers with no product-domain knowledge. Keep rules about bots, threads, approvals, engines and memory with their domains.

| Entry point                    | Responsibility                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@vex/core/utils/guards`       | Presence, value and key guards; distinguish own keys from inherited keys when reading untrusted data                                                   |
| `@vex/core/utils/errors`       | Extract a caught `Error` message with an explicit fallback                                                                                             |
| `@vex/core/utils/json`         | JSON schema and best-effort JSON conversion; follows the schema's acceptance rules, not a guarantee of stringifiability for circular in-memory objects |
| `@vex/core/utils/hash`         | Lowercase SHA-256 of UTF-8 text; preserves bytes without trimming or normalization                                                                     |
| `@vex/core/utils/private-host` | `isPrivateHost`: loopback, private, link-local, CGNAT and metadata hosts in either IP family, with trailing dots; the one check every URL gate shares  |
| `@vex/core/utils/cut-text`     | `cutText(text, limit)`: tool output cut to a limit with a note of how many characters were left out                                                    |
| `src/utils/text.ts` (internal) | Plain Markdown previews, whitespace folding and clipping                                                                                               |

These are the only entry points: there are no `shared/*` aliases, parallel implementations or forwarding source files.

The byte-oriented skill digest remains owned by skills. Random credential generation and constant-time comparisons remain at their security-owning modules; this pass only consolidates identical text hashing.
