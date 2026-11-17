/**
 * Points this repository at the tracked .githooks directory, so every worktree of it runs the same
 * pre-push check. Recommended through `bun run hooks`: Bun does not run the root `prepare` script,
 * so a fresh clone needs that one command before any push is gated.
 */
if (process.argv.includes("--help")) {
  process.stdout.write(
    [
      "Installs the tracked pre-push hook by setting core.hooksPath to .githooks.",
      "One install covers every worktree of this checkout. A fresh clone needs `bun run hooks` once,",
      "because Bun does not run the root prepare script. Bypass one push with VEX_SKIP_HOOKS=1.",
      "",
    ].join("\n"),
  )
} else {
  const installed = Bun.spawnSync({
    cmd: ["git", "config", "core.hooksPath", ".githooks"],
    stdout: "ignore",
    stderr: "ignore",
  })

  if (!installed.success) {
    process.stderr.write("install-hooks: git refused core.hooksPath, so pushes are not gated\n")
  }
}
