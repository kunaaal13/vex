import { randomUUID } from "node:crypto"
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join, relative, resolve as resolvePath, sep } from "node:path"

import type { RunnerEngine, RunnerTurn } from "@vex/core/protocol/runner"

import { runnerAuthorization, type RunnerConfig } from "./config"

/**
 * Where each CLI looks for project skills in its working folder. Project skills, so the user's own
 * `~/.codex` and `~/.claude` skills stay as they are.
 */
const SKILLS_DIRS: Record<RunnerEngine, string> = {
  codex: ".agents/skills",
  "claude-code": ".claude/skills",
}

/** Writes the bot's skills into its folder, replacing the last turn's (Vex owns this dir). */
export function writeSkills(engine: RunnerEngine, cwd: string, skills: RunnerTurn["skills"]): void {
  const dir = join(cwd, SKILLS_DIRS[engine])
  const parent = lstatSync(dirname(dir), { throwIfNoEntry: false })

  if (parent && !parent.isDirectory()) throw new Error("Refused an unsafe skills folder")

  rmSync(dir, { recursive: true, force: true })

  for (const skill of skills) {
    const folder = join(dir, skill.name)

    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, "SKILL.md"), skill.markdown)

    // Its references and scripts beside it; a path that would leave the folder is skipped.
    for (const file of skill.files) {
      if (file.path.includes("\\") || file.path.includes(":")) continue

      const target = resolvePath(folder, file.path)
      const inside = relative(folder, target)

      if (!inside || inside.startsWith("..") || isAbsolute(inside)) continue

      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, file.content)
    }
  }
}

/**
 * Downloads the files attached to a turn's message into the bot's folder. Each path comes from
 * Vex as `attachments/<seq>/<name>`; one that would land outside `cwd` is refused.
 */
export async function writeAttachments(
  config: RunnerConfig,
  cwd: string,
  attachments: RunnerTurn["attachments"],
  signal: AbortSignal,
): Promise<void> {
  for (const attachment of attachments) {
    const target = resolvePath(cwd, attachment.path)
    const inside = relative(cwd, target)

    if (inside.startsWith("..") || inside === target) {
      throw new Error(`Refused an attachment path outside the bot's folder: ${attachment.path}`)
    }

    const response = await fetch(`${config.url}/runner/attachments/${attachment.id}`, {
      headers: { Authorization: runnerAuthorization(config) },
      signal,
    })

    if (!response.ok) {
      throw new Error(`Could not download ${attachment.path} (HTTP ${response.status})`)
    }

    const bytes = new Uint8Array(await response.arrayBuffer())

    signal.throwIfAborted()
    let folder = cwd

    for (const part of dirname(inside).split(sep)) {
      folder = join(folder, part)
      const existing = lstatSync(folder, { throwIfNoEntry: false })

      if (!existing) mkdirSync(folder)
      else if (!existing.isDirectory()) throw new Error("Refused an unsafe attachment folder")
    }

    const existing = lstatSync(target, { throwIfNoEntry: false })

    if (existing && (!existing.isFile() || existing.nlink > 1))
      throw new Error("Refused an unsafe attachment file")

    // Replace the directory entry instead of truncating an inode that could gain another link.
    const temporary = join(folder, `.vex-attachment-${randomUUID()}.tmp`)
    const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
    const file = openSync(temporary, flags, existing ? existing.mode & 0o777 : 0o600)

    try {
      try {
        writeFileSync(file, bytes)
      } finally {
        closeSync(file)
      }

      renameSync(temporary, target)
    } finally {
      rmSync(temporary, { force: true })
    }
  }
}
