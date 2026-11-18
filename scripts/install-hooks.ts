/**
 * Points this repository at the tracked .githooks directory, so every worktree of it runs the same
 * pre-push gate. Bun does not run the root `prepare` script, so `bun run hooks` is a required step
 * once per clone; the help text below says so instead of implying `bun install` is enough.
 */
import { accessSync, chmodSync, constants, lstatSync, readFileSync } from "node:fs"

const HOOKS_PATH = ".githooks"
const HOOK_PATH = `${HOOKS_PATH}/pre-push`

/** Runs git with no output, reporting the exit status and whatever stdout it produced. */
function git(args: string[]) {
  const result = Bun.spawnSync({ cmd: ["git", ...args], stderr: "pipe" })

  return { ok: result.success, out: result.stdout?.toString().trim() ?? "" }
}

/**
 * The hook file git itself would run, from git's own path resolution rather than a guess at it.
 */
function hookPath(): string {
  return git(["rev-parse", "--git-path", "hooks/pre-push"]).out
}

/**
 * Everything that makes the hook the wrong file, or null when the tracked gate is where git would
 * look. Three things have to hold: git resolves the path to the tracked hook and nowhere else, that
 * path is a regular file rather than a directory or a symlink to something else, and its bytes are
 * the gate at HEAD rather than a local edit.
 *
 * Setting a mode cannot fix any of this, so the repair asks this first and stops here, which is what
 * keeps it from chmodding a symlink's target on the way to refusing it.
 */
function identityProblem(): string | null {
  const path = hookPath()

  if (path !== HOOK_PATH) {
    return `git would run ${path || "no hook"}, not ${HOOK_PATH}. Run \`bun run hooks\` once.`
  }

  const stat = lstatSync(path, { throwIfNoEntry: false })

  if (!stat) {
    return `${path} is missing, so nothing refuses a red push. Restore it with \`git checkout ${path}\`.`
  }

  if (!stat.isFile()) {
    return `${path} is not a regular file, so git may run something other than the tracked gate. Replace it with \`git checkout ${path}\`.`
  }

  if (readFileSync(path, "utf8").trim() !== git(["show", `HEAD:${HOOK_PATH}`]).out) {
    return `${path} differs from the gate at HEAD, so what runs is not what was reviewed. Commit the change, or \`git checkout ${path}\`.`
  }

  return null
}

/**
 * What keeps git from running the tracked gate, or null when git runs exactly that file. The last
 * question is git's own: whether this process may execute the hook. Git asks it itself, so this asks
 * the same one instead of reading mode bits, which disagree under ACLs, another owner or a mounted
 * volume.
 */
function hookProblem(): string | null {
  const identity = identityProblem()

  if (identity) return identity

  try {
    accessSync(HOOK_PATH, constants.X_OK)
  } catch {
    return `${HOOK_PATH} is not executable for this user, so git skips it. Run \`bun run hooks\`, which sets the mode.`
  }

  return null
}

if (process.argv.includes("--check")) {
  if (!git(["rev-parse", "--git-dir"]).ok) {
    process.stderr.write("verify: this is not a git checkout, so nothing gates a push here.\n")
    process.exit(1)
  }

  const problem = hookProblem()

  if (problem) {
    process.stderr.write(`verify: ${problem}\n`)
    process.exit(1)
  }
} else if (process.argv.includes("--help")) {
  process.stdout.write(
    [
      "Installs the tracked pre-push gate by setting core.hooksPath to .githooks.",
      "`--check` exits 1 when this checkout has no gate, or when the hook is missing or not executable.",
      "One install covers every worktree of this checkout. Run `bun run hooks` once per clone;",
      "Bun does not run the root prepare script. Bypass one push with VEX_SKIP_HOOKS=1.",
      "",
    ].join("\n"),
  )
} else {
  const repo = git(["rev-parse", "--git-dir"])

  if (!repo.ok) {
    process.stderr.write(
      "install-hooks: this is not a git checkout, so there is no hooks path to set\n",
    )
    process.exit(1)
  }

  const current = git(["config", "--get", "core.hooksPath"]).out

  if (current !== "" && current !== HOOKS_PATH) {
    process.stderr.write(
      `install-hooks: core.hooksPath already points at ${current}, so it was left alone. Point it at ${HOOKS_PATH} yourself if that hook is not worth keeping.\n`,
    )
    process.exit(1)
  }

  if (current === "") {
    const set = git(["config", "core.hooksPath", HOOKS_PATH])

    if (!set.ok) {
      process.stderr.write(`install-hooks: git refused core.hooksPath ${HOOKS_PATH}\n`)
      process.exit(1)
    }
  }

  const identity = identityProblem()

  if (identity) {
    process.stderr.write(`install-hooks: ${identity}\n`)
    process.exit(1)
  }

  chmodSync(HOOK_PATH, 0o755)

  const problem = hookProblem()

  if (problem) {
    process.stderr.write(`install-hooks: ${problem}\n`)
    process.exit(1)
  }
}
