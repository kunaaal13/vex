import type { RunnerEngine } from "@vex/core/protocol/runner"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"

/**
 * How each CLI engine starts inside the sandbox, as data. `secret` is the user's sealed login
 * for that engine (opened by the hub just before the turn); it never leaves this setup.
 */
export interface AcpLaunch {
  cmd: string[]
  env: Record<string, string>
  /**
   * Files written into the container before the CLI starts. `login` marks the CLI's own credential
   * file: if the CLI rewrites it (token refresh), the new contents are sealed back.
   */
  files: { path: string; content: string; login?: true }[]
  /** Where the CLI looks for skills (`<dir>/<name>/SKILL.md`); rewritten before every turn. */
  skillsDir: string
}

export interface AcpCredentials {
  /** The contents of `~/.codex/auth.json` after `codex login` (ChatGPT plan). */
  codexAuth?: string | null
  /** Fallback for Codex without a ChatGPT login. */
  openaiKey?: string | null
  /** Claude plan login: `.credentials.json` from the in-app sign-in, or a `claude setup-token` token. */
  claudeAuth?: string | null
  /** Fallback for Claude Code without a Claude plan login. */
  anthropicKey?: string | null
}

interface CliCredentialProviders {
  hosted: ApiKeyProvider
  fallback: ApiKeyProvider
}

/** The stored login and fallback key each hosted CLI can use. */
export const CLI_CREDENTIAL_PROVIDERS = {
  codex: { hosted: "codex-auth", fallback: "openai" },
  "claude-code": { hosted: "claude-auth", fallback: "anthropic" },
} as const satisfies Record<RunnerEngine, CliCredentialProviders>

const HOME = "/home/agent"

/** Where each CLI keeps its sessions between turns. */
const STATE_DIRS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    codex: `${HOME}/.codex`,
    "claude-code": `${HOME}/.claude`,
  } satisfies Record<string, string>),
)

/** The made-up host the sandbox reaches Vex's `/gw/mcp` on; the Sandbox DO routes it to the Worker. */
export const GATEWAY_HOST = "kriyabot.internal"

/** Set explicitly: `exec` may not inherit the image's environment. */
const PATH = "/usr/local/bin:/usr/bin:/bin"

/**
 * Codex wraps each command in bwrap, which needs user namespaces the container does not allow. The
 * per-user container is already the isolation boundary, so Codex runs unsandboxed inside it and asks
 * (as ACP permission requests → our cards) for actions its auto-review flags as risky.
 */
const CODEX_CONFIG = `sandbox_mode = "danger-full-access"\napproval_policy = "on-request"\n`

/**
 * `stateDir` gives this process its own CLI state (Codex keeps a SQLite database there), so two
 * processes at once (a turn and a model listing) never share it. Defaults to the engine's own.
 */
export function acpLaunch(
  engineId: string,
  creds: AcpCredentials,
  stateDir = STATE_DIRS.get(engineId) ?? `${HOME}/.${engineId}`,
): AcpLaunch {
  switch (engineId) {
    case "codex": {
      // No API key variables unless chosen below, so a subscription login is never silently replaced.
      const base = {
        env: { HOME, PATH, CODEX_HOME: stateDir },
        files: [],
        skillsDir: `${stateDir}/skills`,
      }

      if (creds.codexAuth) {
        return {
          ...base,
          cmd: ["codex-acp"],
          files: [
            { path: `${stateDir}/auth.json`, content: creds.codexAuth, login: true },
            { path: `${stateDir}/config.toml`, content: CODEX_CONFIG },
          ],
        }
      }

      if (creds.openaiKey) {
        return {
          ...base,
          cmd: ["codex-acp"],
          env: { ...base.env, OPENAI_API_KEY: creds.openaiKey },
          files: [{ path: `${stateDir}/config.toml`, content: CODEX_CONFIG }],
        }
      }

      throw new Error("Sign in to Codex in Settings → Models & Plans, or add an OpenAI key")
    }

    case "claude-code": {
      const env = { HOME, PATH, CLAUDE_CONFIG_DIR: stateDir }

      // A `claude setup-token` token pasted in Settings, or the credentials file the in-app sign-in
      // saved (which the CLI refreshes, so it is a login file).
      if (creds.claudeAuth?.startsWith("sk-ant-")) {
        return {
          cmd: ["claude-agent-acp"],
          env: { ...env, CLAUDE_CODE_OAUTH_TOKEN: creds.claudeAuth },
          files: [],
          skillsDir: `${stateDir}/skills`,
        }
      }

      if (creds.claudeAuth) {
        return {
          cmd: ["claude-agent-acp"],
          env,
          files: [
            { path: `${stateDir}/.credentials.json`, content: creds.claudeAuth, login: true },
          ],
          skillsDir: `${stateDir}/skills`,
        }
      }

      if (creds.anthropicKey) {
        return {
          cmd: ["claude-agent-acp"],
          env: { ...env, ANTHROPIC_API_KEY: creds.anthropicKey },
          files: [],
          skillsDir: `${stateDir}/skills`,
        }
      }

      throw new Error("Sign in to Claude in Settings → Models & Plans, or add an Anthropic key")
    }

    default: {
      throw new Error(`No sandbox launch for engine ${engineId}`)
    }
  }
}
