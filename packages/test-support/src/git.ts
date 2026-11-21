import { execFile } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve, sep } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

/** Runs one command and resolves its stdout; rejects when it exits non-zero. */
export type GitSandboxExec = (argv: string[]) => Promise<string>

/**
 * The budget a test that drives real git needs: every write spawns an extra `rev-parse`, so a
 * loaded machine takes seconds per test where an idle one takes a few hundred milliseconds.
 */
export const GIT_TEST_TIMEOUT_MS = 60_000

/** A temporary root that git can neither walk out of nor be pointed out of. */
export interface GitSandbox {
  /** The sandbox's temporary root, the only directory its git commands may touch. */
  readonly root: string
  /** Runs one git argv with the user's git environment removed and every repository confined to `root`. */
  readonly exec: GitSandboxExec
  /** A new empty directory inside `root`, to be initialized as a repository or a work tree. */
  directory(prefix: string): string
  /** A new repository inside `root` holding one commit of `a.txt`. */
  repository(prefix: string): Promise<string>
  /** Deletes `root` and everything inside it. */
  close(): void
}

/**
 * Variables that decide which repository git writes to and whom it says wrote the commit. A git
 * hook exports `GIT_DIR` and its identity, and `git -c` passes its overrides down through
 * `GIT_CONFIG_PARAMETERS`, so a test run from one commits into the repository the hook belongs to,
 * under the author the hook was configured with.
 */
const INHERITED = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_AUTHOR_DATE",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "GIT_COMMITTER_DATE",
]

/** A per-invocation config override, which `GIT_CONFIG_COUNT` enables in numbered pairs. */
const CONFIG_PAIR = /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/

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
  /** The arguments that name a directory, resolved, in a form `git` accepts again. */
  flags: string[]
  /** Every directory the arguments name. */
  directories: string[]
  /** The repository named by `--git-dir`, or null. */
  gitDir: string | null
  /** The work tree named by `-C` or `--work-tree`, or null. */
  workTree: string | null
  /** The arguments other than the ones that name a directory. */
  rest: string[]
  /** The directory the command runs in. */
  cwd: string
}

/** Flags that take their value as the next argument rather than inside it. */
const TAKES_VALUE = new Set(["-c", "--namespace", "--exec-path", "--config-env"])

/** Reads the `-C`, `--git-dir` and `--work-tree` arguments, resolving each against the sandbox root. */
function locationOf(args: string[], root: string): Location {
  const location: Location = {
    flags: [],
    directories: [],
    gitDir: null,
    workTree: null,
    rest: [],
    cwd: root,
  }

  let index = 0

  while (index < args.length) {
    const arg = args[index] ?? ""
    const separate = arg === "-C" || arg === "--git-dir" || arg === "--work-tree"

    if (
      separate ||
      arg.startsWith("-C") ||
      arg.startsWith("--git-dir=") ||
      arg.startsWith("--work-tree=")
    ) {
      const named = separate
        ? (args[index + 1] ?? "")
        : arg.startsWith("-C")
          ? arg.slice(2)
          : arg.slice(arg.indexOf("=") + 1)
      const value = resolve(root, named)
      const flag = arg.startsWith("-C")
        ? "-C"
        : arg.startsWith("--git-dir")
          ? "--git-dir"
          : "--work-tree"

      location.flags.push(flag, value)
      location.directories.push(value)

      if (flag === "-C") {
        location.workTree = value
        location.cwd = value
      } else if (flag === "--work-tree") location.workTree = value
      else location.gitDir = value

      index += separate ? 2 : 1
      continue
    }

    if (TAKES_VALUE.has(arg)) {
      location.rest.push(arg, args[index + 1] ?? "")
      index += 2
      continue
    }

    location.rest.push(arg)
    index += 1
  }

  return location
}

/** Commands that never write, so never need the repository they read to be their own. */
const READS = new Set([
  "cat-file",
  "check-ignore",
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

/** The subcommand of a git argv: its first argument that is neither a flag nor a flag's value. */
function subcommand(args: string[]): string | undefined {
  let index = 0

  while (index < args.length) {
    const arg = args[index] ?? ""

    if (TAKES_VALUE.has(arg)) index += 2
    else if (arg === "-C" || arg === "--git-dir" || arg === "--work-tree") index += 2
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

  return realpathSync.native(current)
}

/** Whether `path` stays inside `root`, after resolving symlinks and a directory not made yet. */
function contained(path: string, root: string): boolean {
  const real = existingAncestor(path)

  return real === root || real.startsWith(`${root}${sep}`)
}

/** Creates a sandbox; call its `close` from `afterAll` so nothing outlives the run. */
export function gitSandbox(): GitSandbox {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "vex-git-sandbox-")))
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

  for (const name of INHERITED) delete env[name]

  for (const name of Object.keys(env)) if (CONFIG_PAIR.test(name)) delete env[name]

  /** Refuses a path outside the sandbox, resolving it the way git will. */
  const refuseOutside = (path: string, what: string): void => {
    if (contained(path, root)) return

    throw new Error(`refused: ${what} ${path} is outside the test sandbox ${root}`)
  }

  /**
   * Refuses a write unless the repository it writes to and the work tree it writes in are both
   * inside the sandbox and are the ones the test named. A directory without a repository of its own
   * would otherwise commit into whichever repository encloses it, and a `.git` file would otherwise
   * move the objects and refs of a real repository from inside a directory that looks sandboxed.
   */
  const refuseForeignRepository = async (location: Location): Promise<void> => {
    const trailer = location.workTree
      ? ["--absolute-git-dir", "--show-toplevel"]
      : ["--absolute-git-dir"]
    const reported = await run("git", [...location.flags, "rev-parse", ...trailer], {
      cwd: root,
      env,
    }).then(
      (result) => result.stdout.trim().split("\n"),
      () => [],
    )
    const [gitDir = "", top = ""] = reported

    if (!gitDir)
      throw new Error(
        `refused: ${location.workTree ?? location.gitDir} has no repository of its own`,
      )

    refuseOutside(gitDir, "the repository")

    if (!location.workTree) return

    const expected = existingAncestor(location.workTree)

    if (top && realpathSync.native(top) === expected) return

    throw new Error(
      `refused: ${location.workTree} resolves to the repository at ${top}, not to one of its own`,
    )
  }

  const exec: GitSandboxExec = async (argv) => {
    const [command = "git", ...args] = argv

    if (command !== "git") throw new Error(`gitSandbox runs git only, not ${command}`)

    const location = locationOf(args, root)
    const name = subcommand(args)

    for (const path of location.directories) refuseOutside(path, "the directory")

    // `git init` and `git clone` make a repository at a positional path, the one other way to name one.
    if (name === "init" || name === "clone") {
      for (const path of location.rest.filter((arg) => !arg.startsWith("-"))) {
        refuseOutside(resolve(root, path), "the directory")
      }
    }

    if (name !== "init" && !READS.has(name ?? "")) await refuseForeignRepository(location)

    const { stdout } = await run(command, [...location.flags, ...location.rest], {
      cwd: location.cwd,
      env,
      maxBuffer: 16 * 1024 * 1024,
    })

    return stdout
  }

  return {
    root,
    exec,
    directory: (prefix) => realpathSync.native(mkdtempSync(join(root, prefix))),
    repository: async (prefix) => {
      const dir = realpathSync.native(mkdtempSync(join(root, prefix)))

      writeFileSync(join(dir, "a.txt"), "a\n")
      await exec(["git", "-C", dir, "init", "--quiet"])
      await exec(["git", "-C", dir, "add", "."])
      await exec(["git", "-C", dir, "commit", "-qm", "a"])

      return dir
    },
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}
