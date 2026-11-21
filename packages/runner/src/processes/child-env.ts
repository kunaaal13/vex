import { delimiter, isAbsolute } from "node:path"

/**
 * Variables the runner never passes to a CLI. Runtime switches of the app around it (Node,
 * Bun, Electron, Vex's own) would change how the CLI and every command it runs behave; vendor
 * API keys and base URLs would quietly move a subscription CLI onto API billing or another
 * endpoint.
 */
const DROPPED = [
  /^NODE_OPTIONS$/,
  /^NODE_PATH$/,
  /^BUN_OPTIONS$/,
  /^ELECTRON_/,
  /^VEX_/,
  // Still dropped: a child CLI must never inherit the app's own switches, whatever they are
  // called on a machine set up before the rename.
  /^KRIYABOT_/,
  /^ANTHROPIC_API_KEY$/,
  /^ANTHROPIC_AUTH_TOKEN$/,
  /^ANTHROPIC_BASE_URL$/,
  /^OPENAI_API_KEY$/,
  /^OPENAI_BASE_URL$/,
  /^CODEX_API_KEY$/,
]

/**
 * `path` without its empty and relative entries. A child runs in a project folder the user may not
 * control, and a relative entry (`.`, `node_modules/.bin`) would let a file there shadow `git` or
 * the CLI. Pure.
 */
export function absolutePath(path: string, separator: string = delimiter): string {
  return path
    .split(separator)
    .filter((entry) => isAbsolute(entry))
    .join(separator)
}

/** A child process's environment: variable name to value, every value set. */
export type ChildEnvironment = Record<string, string>

/**
 * The environment a CLI adapter starts with: the computer's own (PATH, HOME, locale, SSH agent)
 * without {@link DROPPED}, then `extra` on top (what the launcher and the turn need), with only
 * absolute `PATH` entries kept. Pure.
 */
export function childEnvironment(
  parent: Readonly<Record<string, string | undefined>>,
  extra: Readonly<ChildEnvironment>,
): ChildEnvironment {
  const env: ChildEnvironment = {}

  for (const [name, value] of Object.entries(parent)) {
    const dropped = DROPPED.some((pattern) => pattern.test(name))

    if (!dropped && value !== undefined) env[name] = value
  }

  Object.assign(env, extra)

  // Windows spells it `Path`; any spelling is the same variable there.
  for (const name of Object.keys(env)) {
    const value = env[name]

    if (name.toUpperCase() === "PATH" && value !== undefined) env[name] = absolutePath(value)
  }

  return env
}
