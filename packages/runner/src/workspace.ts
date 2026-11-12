import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve as resolvePath } from "node:path"

import type { RunnerEngine, RunnerTurn } from "@kriyabot/protocol/runner"

import { runnerAuthorization, type RunnerConfig } from "./config"

/**
 * Where each CLI looks for project skills in its working folder. Project skills, so the user's own
 * `~/.codex` and `~/.claude` skills stay as they are.
 */
const SKILLS_DIRS: Record<RunnerEngine, string> = {
  codex: ".agents/skills",
  "claude-code": ".claude/skills",
}

/** Writes the bot's skills into its folder, replacing the last turn's (Kriyabot owns this dir). */
export function writeSkills(engine: RunnerEngine, cwd: string, skills: RunnerTurn["skills"]): void {
  const dir = join(cwd, SKILLS_DIRS[engine])

  rmSync(dir, { recursive: true, force: true })

  for (const skill of skills) {
    const folder = join(dir, skill.name)

    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, "SKILL.md"), skill.markdown)

    // Its references and scripts beside it; a path that would leave the folder is skipped.
    for (const file of skill.files) {
      const target = resolvePath(folder, file.path)
      const inside = relative(folder, target)

      if (!inside || inside.startsWith("..")) continue

      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, file.content)
    }
  }
}

/**
 * Downloads the files attached to a turn's message into the bot's folder. Each path comes from
 * Kriyabot as `attachments/<seq>/<name>`; one that would land outside `cwd` is refused.
 */
export async function writeAttachments(
  config: RunnerConfig,
  cwd: string,
  attachments: RunnerTurn["attachments"],
): Promise<void> {
  for (const attachment of attachments) {
    const target = resolvePath(cwd, attachment.path)
    const inside = relative(cwd, target)

    if (inside.startsWith("..") || inside === target) {
      throw new Error(`Refused an attachment path outside the bot's folder: ${attachment.path}`)
    }

    const response = await fetch(`${config.url}/runner/attachments/${attachment.id}`, {
      headers: { Authorization: runnerAuthorization(config) },
    })

    if (!response.ok) {
      throw new Error(`Could not download ${attachment.path} (HTTP ${response.status})`)
    }

    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, new Uint8Array(await response.arrayBuffer()))
  }
}
