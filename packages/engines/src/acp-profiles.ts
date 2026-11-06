/**
 * How each CLI engine starts inside the sandbox, as data. `secret` is the user's sealed login
 * for that engine (opened by the hub just before the turn); it never leaves this setup.
 */
export interface AcpLaunch {
  cmd: string[]
  env: Record<string, string>
  /** Files written into the container before the CLI starts, e.g. a CLI's own login file. */
  files: { path: string; content: string }[]
}

export interface AcpCredentials {
  /** `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`. */
  claudeToken?: string | null
  /** The contents of `~/.codex/auth.json` after `codex login` (ChatGPT plan). */
  codexAuth?: string | null
  /** Fallback for Codex without a ChatGPT login. */
  openaiKey?: string | null
}

const HOME = "/home/agent"

/** Set explicitly: `exec` may not inherit the image's environment. */
const PATH = "/usr/local/bin:/usr/bin:/bin"

export function acpLaunch(engineId: string, creds: AcpCredentials): AcpLaunch {
  // No API key variables unless chosen below, so a subscription login is never silently replaced.
  const base = { env: { HOME, PATH }, files: [] }

  switch (engineId) {
    case "claude-code": {
      if (!creds.claudeToken)
        throw new Error("Add your Claude Code token in Settings (run `claude setup-token`)")

      return {
        ...base,
        cmd: ["claude-agent-acp"],
        env: {
          ...base.env,
          CLAUDE_CODE_OAUTH_TOKEN: creds.claudeToken,
          CLAUDE_CODE_EXECUTABLE: "/usr/local/bin/claude",
        },
      }
    }

    case "codex": {
      if (creds.codexAuth) {
        return {
          ...base,
          cmd: ["codex-acp"],
          files: [{ path: `${HOME}/.codex/auth.json`, content: creds.codexAuth }],
        }
      }

      if (creds.openaiKey) {
        return {
          ...base,
          cmd: ["codex-acp"],
          env: { ...base.env, OPENAI_API_KEY: creds.openaiKey },
        }
      }

      throw new Error("Add your Codex login (auth.json) or an OpenAI key in Settings")
    }

    default: {
      throw new Error(`No sandbox launch for engine ${engineId}`)
    }
  }
}
