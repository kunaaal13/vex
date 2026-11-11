# @kriyabot/skills

Skills: reusable written instructions (Agent Skills `SKILL.md` format) a user keeps in their library and gives to bots.

| Import                            | Contents                                                                                                                                                                                                                                                                                  | Kind             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `@kriyabot/skills/skill-md`       | `parseSkillMd(text)` → `SkillDoc` or a user-facing error, `toSkillMd(skill)`, `skillSlug`, `SKILL_NAME`, `SkillDoc` (with optional `files`)                                                                                                                                               | pure             |
| `@kriyabot/skills/skill-ref`      | `parseSkillRef(input)` (an npx skills add command, `owner/repo`, GitHub link, skills.sh page or domain → `SkillRef`; commands are never run), `skillSource(ref)`, `SkillSourceError`, `GithubSkillRef`, `SiteSkillRef`                                                                    | pure             |
| `@kriyabot/skills/skill-bundle`   | `parseTar`, `stripRoot`, `findSkills(files)` (every folder with a SKILL.md, its text files as resources), `pickSkills`, `skillDigest`, `sha256`, `isSafeSkillPath`, `toFoundSkill`, `MAX_SKILL_FILE_BYTES` (256 KiB), `MAX_SKILL_BYTES` (1 MiB), `FoundSkill`, `SkillFile`, `ArchiveFile` | pure (WebCrypto) |
| `@kriyabot/skills/skill-fetch`    | `fetchSkillBundle(ref, version?)`: a GitHub repo's skills from codeload at a commit, or a site's from its Agent Skills index (each checked against its published digest); `SkillBundle`                                                                                                   | effectful        |
| `@kriyabot/skills/bundled-skills` | `BUNDLED_SKILLS` (`writing-for-agents`, seeded as a global skill for every user), `SKILL_WRITING_GUIDE`                                                                                                                                                                                   | data             |
| `@kriyabot/skills/skill-prompt`   | `skillIndex(skills)` (system prompt section: names and descriptions), `SKILL_READ_TOOL`                                                                                                                                                                                                   | pure             |

- API engines see only the index; the full instructions load through the `skill_read` built-in tool, so unused skills cost a line each.
- CLI engines (Codex, Claude Code) get each skill as `skills/<name>/SKILL.md` in their state dir and load them natively.
- A skill is either global (every bot) or given to chosen bots.
