/** Brackets each value in the login shell's output, so rc-file noise around it is ignored. */
export const SHELL_ENV_MARKER = "__KRIYABOT_ENV__"

/** Variables copied from the login shell into the app (and so into every CLI it starts). */
export const SHELL_ENV_NAMES = [
  "PATH",
  "SSH_AUTH_SOCK",
  "LANG",
  "LC_ALL",
  "NODE_EXTRA_CA_CERTS",
  "HOMEBREW_PREFIX",
] as const

/** One variable copied from the login shell. */
export type ShellEnvName = (typeof SHELL_ENV_NAMES)[number]

/** The copied variables the login shell sets, by name. */
export type ShellEnv = Partial<Record<ShellEnvName, string>>

/** The shell command that prints each variable between markers. */
export function shellEnvCommand(): string {
  return SHELL_ENV_NAMES.map(
    (name) => `printf '${SHELL_ENV_MARKER}'; printenv ${name}; printf '${SHELL_ENV_MARKER}\\n'`,
  ).join("; ")
}

/** The values the probe printed, by name; a variable the shell does not set is left out. */
export function parseShellEnv(output: string): ShellEnv {
  const pattern = new RegExp(`${SHELL_ENV_MARKER}([\\s\\S]*?)${SHELL_ENV_MARKER}`, "g")
  const values = [...output.matchAll(pattern)].map((match) => (match[1] ?? "").trim())
  const env: ShellEnv = {}

  SHELL_ENV_NAMES.forEach((name, index) => {
    const value = values[index]

    if (value) env[name] = value
  })

  return env
}

/**
 * `inherited` PATH with the shell's entries first, duplicates dropped, and only absolute entries
 * kept: a CLI runs in a project folder, where a relative entry would let its files shadow `git`.
 */
export function mergePath(shell: string | undefined, inherited: string | undefined): string {
  const parts = [...(shell ?? "").split(":"), ...(inherited ?? "").split(":")]

  return [...new Set(parts.filter((part) => part.startsWith("/")))].join(":")
}
