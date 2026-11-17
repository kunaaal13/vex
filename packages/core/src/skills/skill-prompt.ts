import type { SkillDoc } from "./skill-md"

/** The tool API engines call to load a skill's instructions when its description fits the task. */
export const SKILL_READ_TOOL = "skill_read"

/**
 * The skills section of an API engine's system prompt: names and descriptions only. The full
 * instructions load on demand through `skill_read`, so many skills cost little until used.
 */
export function skillIndex(skills: readonly Pick<SkillDoc, "name" | "description">[]): string {
  if (skills.length === 0) return ""

  return [
    `You have skills: written instructions for particular tasks. When a task matches a skill's description, call ${SKILL_READ_TOOL} with its name first and follow what it says.`,
    ...skills.map((skill) => `- ${skill.name}: ${skill.description}`),
  ].join("\n")
}
