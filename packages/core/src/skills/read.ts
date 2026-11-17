import type { ToolCallOutcome } from "@vex/core/engines/engine"
import type { SkillDoc } from "@vex/core/skills/skill-md"

/** `skill_read`: a skill's instructions with its files listed, or one of its files by path. */
export function readSkill(skill: SkillDoc, path: string): ToolCallOutcome {
  const files = skill.files ?? []

  if (path) {
    const file = files.find((entry) => entry.path === path)

    if (file) return { ok: true, output: file.content }

    return {
      ok: false,
      output: `${skill.name} has no file ${path}. Its files: ${files.map((entry) => entry.path).join(", ") || "none"}`,
    }
  }

  if (files.length === 0) return { ok: true, output: skill.body }

  const list = files.map((entry) => `- ${entry.path}`).join("\n")

  return {
    ok: true,
    output: `${skill.body}\n\n[Files of this skill; read one with skill_read and file]\n${list}`,
  }
}
