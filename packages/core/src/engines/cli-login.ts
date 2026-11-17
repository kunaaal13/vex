import { z } from "zod"

/**
 * What the user needs to finish a CLI's sign-in in their own browser.
 * - `device` (Codex): open `url`, type the `code` shown here.
 * - `paste` (Claude): open `url`, approve, then type the code the vendor's page shows back here.
 */
export const LoginPrompt = z.object({
  kind: z.enum(["device", "paste"]),
  url: z.url(),
  code: z.string().nullable(),
  /** Epoch ms after which the sign-in no longer works. */
  expiresAt: z.number(),
})

export type LoginPrompt = z.infer<typeof LoginPrompt>

/** How long a pending sign-in stays valid (Codex says its device code "expires in 15 minutes"). */
export const LOGIN_TTL_MS = 15 * 60_000

/** One engine's sign-in, as data. */
export interface LoginFlow {
  kind: LoginPrompt["kind"]
  cmd: string[]
  /** Variables that point the CLI at a throwaway state dir, so the sign-in touches nothing else. */
  env: (stateDir: string) => Record<string, string>
  /** The file, relative to the state dir, that holds the login once the CLI is done. */
  loginFile: string
}

const LOGIN_FLOWS: ReadonlyMap<string, LoginFlow> = new Map(
  Object.entries({
    codex: {
      kind: "device",
      cmd: ["codex", "login", "--device-auth"],
      env: (stateDir) => ({ CODEX_HOME: stateDir }),
      loginFile: "auth.json",
    },
    // Reads the pasted-back code on stdin (setup-token needs a terminal, this does not) and writes
    // `.credentials.json` into the state dir.
    "claude-code": {
      kind: "paste",
      cmd: ["claude", "auth", "login", "--claudeai"],
      env: (stateDir) => ({ CLAUDE_CONFIG_DIR: stateDir }),
      loginFile: ".credentials.json",
    },
  } satisfies Record<string, LoginFlow>),
)

export function loginFlow(engineId: string): LoginFlow {
  const flow = LOGIN_FLOWS.get(engineId)

  if (!flow) throw new Error(`${engineId} has no sign-in flow`)

  return flow
}

/** ANSI escape sequences (colours, cursor moves) the CLIs wrap their output in. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g")

const URL_PATTERN = /https:\/\/\S+/
const DEVICE_CODE_PATTERN = /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/

export const stripAnsi = (text: string) => text.replace(ANSI, "")

/** The sign-in prompt from a CLI's output so far, or null until everything it needs is printed. */
export function parseLoginPrompt(
  kind: LoginPrompt["kind"],
  output: string,
  now: number,
): LoginPrompt | null {
  const text = stripAnsi(output)
  const url = URL_PATTERN.exec(text)?.[0]

  if (!url) return null

  if (kind === "paste") return { kind, url, code: null, expiresAt: now + LOGIN_TTL_MS }

  const code = DEVICE_CODE_PATTERN.exec(text)?.[0]

  return code ? { kind, url, code, expiresAt: now + LOGIN_TTL_MS } : null
}
