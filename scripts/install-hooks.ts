/**
 * Points this repository at the tracked .githooks directory, so every worktree of it runs the same
 * pre-push gate. Bun does not run the root `prepare` script, so `bun run hooks` is a required step
 * once per clone; the help text below says so instead of implying `bun install` is enough.
 */
const HOOKS_PATH = ".githooks"

/** Runs git with no output, reporting the exit status and whatever stdout it produced. */
function git(args: string[]) {
  const result = Bun.spawnSync({ cmd: ["git", ...args], stderr: "pipe" })

  return { ok: result.success, out: result.stdout?.toString().trim() ?? "" }
}

if (process.argv.includes("--check")) {
  const repo = git(["rev-parse", "--git-dir"])
  const current = repo.ok ? git(["config", "--get", "core.hooksPath"]).out : ""

  if (current !== HOOKS_PATH) {
    process.stderr.write(
      `verify: no pre-push gate in this checkout (core.hooksPath is ${current || "unset"}), so a red push would go out unguarded. Run \`bun run hooks\` once, then verify again.\n`,
    )
    process.exit(1)
  }
} else if (process.argv.includes("--help")) {
  process.stdout.write(
    [
      "Installs the tracked pre-push gate by setting core.hooksPath to .githooks.",
      "`--check` exits 1 when this checkout has no gate, which is what bun run verify asks first.",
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

  const current = git(["config", "--get", "core.hooksPath"])

  if (current.out !== "" && current.out !== HOOKS_PATH) {
    process.stderr.write(
      `install-hooks: core.hooksPath already points at ${current.out}, so it was left alone. Point it at ${HOOKS_PATH} yourself if that hook is not worth keeping.\n`,
    )
    process.exit(1)
  }

  if (current.out === HOOKS_PATH) {
    process.exit(0)
  }

  const set = git(["config", "core.hooksPath", HOOKS_PATH])

  if (!set.ok) {
    process.stderr.write(`install-hooks: git refused core.hooksPath ${HOOKS_PATH}\n`)
    process.exit(1)
  }
}
