import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir, userInfo } from "node:os"
import { join } from "node:path"

import type { PlanUsage } from "@vex/core/engines/plan-usage-schema"
import { readClaudeUsage, readCodexUsage } from "@vex/engines/plan-usage-fetch"

/** A read is reused this long, so the sidebar's polling never reaches the vendors more often. */
const TTL_MS = 2 * 60_000

/** `claude auth status` (which renews an expired login) runs at most this often. */
const RENEW_EVERY_MS = 5 * 60_000

/** Where Claude Code keeps its login on macOS when not in a file. */
const CLAUDE_KEYCHAIN_SERVICE = "Claude Code-credentials"

/** Runs a program and resolves its stdout, or null when it fails or takes over `timeout` ms. */
function run(program: string, args: string[], timeout: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(program, args, { timeout, encoding: "utf8" }, (error, stdout) =>
      resolve(error ? null : stdout),
    )
  })
}

/** A file's contents, or null. */
function readText(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : null
  } catch {
    return null
  }
}

/** Keychain values sometimes come back hex-encoded; JSON is returned as it is. */
function decodeKeychain(value: string): string {
  const trimmed = value.trim()

  if (trimmed.startsWith("{") || !/^[0-9a-f]+$/i.test(trimmed)) return trimmed

  return Buffer.from(trimmed, "hex").toString("utf8")
}

/**
 * Claude Code's login on this computer: `.credentials.json` in its config folder, else (macOS)
 * the Keychain item it saves. Read only: the CLI owns it. macOS may ask once to allow the read.
 */
async function claudeLogin(): Promise<string | null> {
  const dir = process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude")
  const file = readText(join(dir, ".credentials.json"))

  if (file) return file

  if (process.platform !== "darwin") return null

  const secret = await run(
    "security",
    ["find-generic-password", "-s", CLAUDE_KEYCHAIN_SERVICE, "-a", userInfo().username, "-w"],
    10_000,
  )

  return secret ? decodeKeychain(secret) : null
}

/** Codex's login on this computer: `auth.json` in `CODEX_HOME` (default `~/.codex`). */
function codexLogin(): string | null {
  return readText(join(process.env["CODEX_HOME"] ?? join(homedir(), ".codex"), "auth.json"))
}

/**
 * Plan usage from this computer's own Claude Code and Codex logins (the ones the runner uses),
 * read from the user's network. An expired Claude login is renewed by the CLI itself
 * (`claude auth status`), never here: its refresh token is single-use and belongs to the CLI.
 */
export class LocalPlanUsage {
  private cache: { at: number; usage: PlanUsage[] } | null = null
  private renewedAt = 0

  constructor(private readonly claudeBinary: () => string | null) {}

  async read(): Promise<PlanUsage[]> {
    const now = Date.now()

    if (this.cache && now - this.cache.at < TTL_MS) return this.cache.usage

    const usage = await Promise.all([this.claude(now), this.codex(now)])

    this.cache = { at: now, usage }

    return usage
  }

  private async claude(now: number): Promise<PlanUsage> {
    const engineId = "claude-code"
    const login = await claudeLogin()

    if (!login)
      return { engineId, status: "signed-out", plan: null, windows: [], lines: [], checkedAt: now }

    const first = await readClaudeUsage(login, now)
    const binary = this.claudeBinary()
    const renew = first.status === "stale" && binary && now - this.renewedAt > RENEW_EVERY_MS

    if (!renew) return { engineId, ...first, checkedAt: now }

    this.renewedAt = now
    await run(binary, ["auth", "status"], 20_000)

    const renewed = await claudeLogin()

    return { engineId, ...(renewed ? await readClaudeUsage(renewed, now) : first), checkedAt: now }
  }

  private async codex(now: number): Promise<PlanUsage> {
    const engineId = "codex"
    const login = codexLogin()

    if (!login)
      return { engineId, status: "signed-out", plan: null, windows: [], lines: [], checkedAt: now }

    return { engineId, ...(await readCodexUsage(login, now)), checkedAt: now }
  }
}
