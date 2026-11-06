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
}

export interface AcpCredentials {
  /** The contents of `~/.codex/auth.json` after `codex login` (ChatGPT plan). */
  codexAuth?: string | null
  /** Fallback for Codex without a ChatGPT login. */
  openaiKey?: string | null
}

const HOME = "/home/agent"

/** The made-up host the sandbox reaches Kriyabot's `/gw/mcp` on; the Sandbox DO routes it to the Worker. */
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
 * processes at once (a turn and a model listing) never share it.
 */
export function acpLaunch(
  engineId: string,
  creds: AcpCredentials,
  stateDir = `${HOME}/.codex`,
): AcpLaunch {
  // No API key variables unless chosen below, so a subscription login is never silently replaced.
  const base = { env: { HOME, PATH, CODEX_HOME: stateDir }, files: [] }

  switch (engineId) {
    case "codex": {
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

      throw new Error("Add your Codex login (auth.json) or an OpenAI key in Settings")
    }

    default: {
      throw new Error(`No sandbox launch for engine ${engineId}`)
    }
  }
}
