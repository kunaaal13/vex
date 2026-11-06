# @kriyabot/skills

Skills: reusable written instructions (Agent Skills `SKILL.md` format) a user keeps in their library and gives to bots.

| Import                            | Contents                                                                                                            | Kind |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---- |
| `@kriyabot/skills/skill-md`       | `parseSkillMd(text)` → `SkillDoc` or a user-facing error, `toSkillMd(skill)`, `skillSlug`, `SKILL_NAME`, `SkillDoc` | pure |
| `@kriyabot/skills/skill-sources`  | `skillMdUrl(input)`: a GitHub file or folder link (or raw URL) → the raw `SKILL.md` URL                             | pure |
| `@kriyabot/skills/bundled-skills` | `BUNDLED_SKILLS` (`writing-for-agents`, seeded as a global skill for every user), `SKILL_WRITING_GUIDE`             | data |
| `@kriyabot/skills/skill-prompt`   | `skillIndex(skills)` (system prompt section: names and descriptions), `SKILL_READ_TOOL`                             | pure |

- API engines see only the index; the full instructions load through the `skill_read` built-in tool, so unused skills cost a line each.
- CLI engines (Codex, Claude Code) get each skill as `skills/<name>/SKILL.md` in their state dir and load them natively.
- A skill is either global (every bot) or given to chosen bots.
