/**
 * Points this repository at the tracked .githooks directory, so every worktree of it runs the same
 * pre-push check. `bun install` runs this through the `prepare` script.
 */
const installed = Bun.spawnSync({
  cmd: ["git", "config", "core.hooksPath", ".githooks"],
  stdout: "ignore",
  stderr: "ignore",
})

if (!installed.success) {
  process.stderr.write("install-hooks: git refused core.hooksPath, so pushes are not gated\n")
}
