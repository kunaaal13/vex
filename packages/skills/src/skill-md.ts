import { isUndefined } from "@kriyabot/shared/guards"

/**
 * `SKILL.md` files (Agent Skills format): YAML frontmatter with `name` and `description`, then the
 * instructions as markdown. Only the frontmatter subset skills use is read: plain, quoted and
 * folded (`>`, `|`) scalars.
 */

/**
 * A skill as Kriyabot stores it. `body` is the markdown after the frontmatter; `files` are its other
 * files (references, scripts), relative to its folder, when it has any.
 */
export interface SkillDoc {
  name: string
  description: string
  body: string
  files?: { path: string; content: string }[]
}

/** Skill names are folder names: lowercase letters, digits and dashes. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

/** `key: value` pairs from a frontmatter block, joining folded and indented continuation lines. */
function frontmatterFields(block: string): Map<string, string> {
  const fields = new Map<string, string>()
  let key: string | null = null
  let lines: string[] = []
  let folded = true

  const flush = () => {
    if (key) fields.set(key, lines.join(folded ? " " : "\n").trim())
  }

  for (const line of block.split(/\r?\n/)) {
    const field = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)

    if (!isUndefined(field?.[1])) {
      flush()
      key = field[1]
      const value = field[2]?.trim() ?? ""

      folded = value !== "|"
      lines = value === ">" || value === "|" || value === "" ? [] : [unquote(value)]
    } else if (key && /^\s+\S/.test(line)) {
      lines.push(line.trim())
    }
  }

  flush()

  return fields
}

function unquote(value: string): string {
  const quoted = /^(["'])([\s\S]*)\1$/.exec(value)

  return quoted?.[2] ?? value
}

/** A slug from any name: lowercase, dashes, at most 64 characters. */
export function skillSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
}

/** Reads a `SKILL.md`. Errors say what is missing, in words a user can act on. */
export function parseSkillMd(
  text: string,
): { ok: true; skill: SkillDoc } | { ok: false; error: string } {
  const match = FRONTMATTER.exec(text.replace(/^﻿/, "").trimStart())

  if (!match) {
    return { ok: false, error: "A SKILL.md starts with a --- block holding name and description" }
  }

  const fields = frontmatterFields(match[1] ?? "")
  const name = skillSlug(fields.get("name") ?? "")
  const description = fields.get("description") ?? ""
  const body = (match[2] ?? "").trim()

  if (!SKILL_NAME.test(name)) return { ok: false, error: "The skill needs a name in its --- block" }

  if (!description) return { ok: false, error: "The skill needs a description in its --- block" }

  if (!body) return { ok: false, error: "The skill has no instructions after its --- block" }

  return { ok: true, skill: { name, description, body } }
}

/** The skill back as a `SKILL.md`, for CLIs that load skills from files. */
export function toSkillMd(skill: SkillDoc): string {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body}\n`
}
