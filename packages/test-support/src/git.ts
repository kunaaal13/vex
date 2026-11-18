import { execFile } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve, sep } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

/** Runs one command and resolves its stdout; rejects when it exits non-zero. */
export type GitSandboxExec = (argv: string[]) => Promise<string>

/** A temporary root that git can neither walk out of nor be pointed out of. */
export interface GitSandbox {
  /** The sandbox's temporary root, the only directory its git commands may touch. */
  readonly root: string
  /** Runs one git argv with the user's git environment removed and the repository confined to `root`. */
  readonly exec: GitSandboxExec
  /** A new empty directory inside `root`, to be initialized as a repository or a work tree. */
  directory(prefix: string): string
  /** A new repository inside `root` holding one commit of `a.txt`. */
  repository(prefix: string): Promise<string>
  /** Deletes `root` and everything inside it. */
  close(): void
}

/**
 * Variables that point git at a repository without saying so in argv. A git hook exports
 * `GIT_DIR` in particular, so a test run from one commits into the repository the hook belongs to.
 */
const POINTERS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_CONFIG",
]

/** The identity and defaults a sandboxed git gets, in place of the user's own global config. */
const CONFIG = `[user]
	name = Vex Test
	email = test@vex.invalid
[init]
	defaultBranch = main
[commit]
	gpgsign = false
[tag]
	gpgsign = false
`

/** Where a command's arguments point git. */
interface Location {
  /** The arguments that name a directory, in a form `git` accepts again. */
  flags: string[]
  /** Every directory the arguments name. */
  directories: string[]
  /** The directory whose repository the command must work in, or null when it names none. */
  expected: string | null
  /** The directory the command runs in. */
  cwd: string
}

/** The path an argument names, taken from its own text or from the argument after it. */
function pathOf(arg: string, next: string): string {
  if (arg === "-C" || arg === "--git-dir" || arg === "--work-tree") return next

  if (arg.startsWith("-C")) return arg.slice(2)

  return arg.slice(arg.indexOf("=") + 1)
}

/** Reads the `-C`, `--git-dir` and `--work-tree` arguments, which are how a command names its repository. */
function locationOf(args: string[], root: string): Location {
  const location: Location = { flags: [], directories: [], expected: null, cwd: root }

  for (const [index, arg] of args.entries()) {
    const separate = arg === "-C" || arg === "--git-dir" || arg === "--work-tree"
    const inline = arg.startsWith("--git-dir=") || arg.startsWith("--work-tree=")
    const short = arg.startsWith("-C") && arg.length > 2

    if (!separate && !inline && !short) continue

    const value = pathOf(arg, args[index + 1] ?? "")

    if (!value) continue

    location.directories.push(value)

    if (arg === "-C" || short) {
      location.flags.push("-C", value)
      location.cwd = resolve(value)
      location.expected = value
    } else {
      location.flags.push(...(separate ? [arg, value] : [arg]))
    }

    if (arg.startsWith("--work-tree")) location.expected = value
  }

  return location
}

/** Commands that never write, so never need the repository they read to be their own. */
const READS = new Set([
  "cat-file",
  "check-ref-format",
  "count-objects",
  "describe",
  "diff",
  "for-each-ref",
  "log",
  "ls-files",
  "ls-tree",
  "merge-base",
  "name-rev",
  "rev-list",
  "rev-parse",
  "show",
  "show-ref",
  "status",
  "version",
])

/** The flags that take their value as the next argument rather than inside it. */
const TAKES_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"])

/** The subcommand of a git argv: its first argument that is neither a flag nor a flag's value. */
function subcommand(args: string[]): string | undefined {
  let index = 0

  while (index < args.length) {
    const arg = args[index] ?? ""

    if (TAKES_VALUE.has(arg)) index += 2
    else if (arg.startsWith("-")) index += 1
    else return arg
  }

  return undefined
}

/** The path of the deepest directory that exists, with symlinks resolved. */
function existingAncestor(path: string): string {
  let current = resolve(path)

  while (!existsSync(current)) {
    const parent = dirname(current)

    if (parent === current) return current

    current = parent
  }

  return realpathSync(current)
}

/** Whether `path` stays inside `root`, after resolving symlinks and a directory not made yet. */
function contained(path: string, root: string): boolean {
  const real = existingAncestor(path)

  return real === root || real.startsWith(`${root}${sep}`)
}

/** Creates a sandbox; call its `close` from `afterAll` so nothing outlives the run. */
export function gitSandbox(): GitSandbox {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vex-git-sandbox-")))
  const home = join(root, "home")

  mkdirSync(home)
  writeFileSync(join(home, ".gitconfig"), CONFIG)

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    // Git searches upward from a directory that has no repository of its own; the ceiling stops
    // that search before it reaches a real one.
    GIT_CEILING_DIRECTORIES: root,
    GIT_TERMINAL_PROMPT: "0",
  }

  for (const name of POINTERS) delete env[name]

  /** Refuses a command that names a directory outside the sandbox. */
  const refuseOutside = (path: string): void => {
    if (contained(path, root)) return

    throw new Error(`refused: ${resolve(path)} is outside the test sandbox ${root}`)
  }

  const verified = new Set<string>()

  /**
   * Refuses a write whose repository is not the directory the test named: a directory without a
   * repository of its own would otherwise commit into whichever repository encloses it.
   */
  const refuseForeignRepository = async (flags: string[], expected: string): Promise<void> => {
    const named = existingAncestor(expected)

    if (verified.has(named)) return

    const probe = await run("git", [...flags, "rev-parse", "--show-toplevel"], {
      cwd: root,
      env,
    }).then(
      (result) => result.stdout.trim(),
      () => "",
    )

    if (!probe) return

    if (realpathSync(probe) !== named) {
      throw new Error(
        `refused: ${expected} resolves to the repository at ${probe}, not to one of its own`,
      )
    }

    verified.add(named)
  }

  const exec: GitSandboxExec = async (argv) => {
    const [command = "git", ...args] = argv

    if (command !== "git") throw new Error(`gitSandbox runs git only, not ${command}`)

    const { flags, directories, expected, cwd } = locationOf(args, root)

    for (const path of directories) refuseOutside(path)

    for (const arg of args.filter((arg) => arg.startsWith("/"))) refuseOutside(arg)

    const writes = !READS.has(subcommand(args) ?? "")

    if (expected && writes) await refuseForeignRepository(flags, expected)

    const { stdout } = await run(command, args, { cwd, env, maxBuffer: 16 * 1024 * 1024 })

    return stdout
  }

  return {
    root,
    exec,
    directory: (prefix) => realpathSync(mkdtempSync(join(root, prefix))),
    repository: async (prefix) => {
      const dir = realpathSync(mkdtempSync(join(root, prefix)))

      writeFileSync(join(dir, "a.txt"), "a\n")
      await exec(["git", "-C", dir, "init", "--quiet"])
      await exec(["git", "-C", dir, "add", "."])
      await exec(["git", "-C", dir, "commit", "-qm", "a"])

      return dir
    },
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}
