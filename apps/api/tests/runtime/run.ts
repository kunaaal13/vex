import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Only this launcher inherits the shell. The build and runtime receive no service credentials.
const directory = await mkdtemp(join(tmpdir(), "vex-worker-smoke-"))

try {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "--no-install", join(import.meta.dir, "smoke.ts")],
    {
      cwd: directory,
      env: {
        HOME: directory,
        TMPDIR: directory,
        PATH: process.env.PATH ?? "",
        NODE_ENV: "production",
        VEX_RUNTIME_DIRECTORY: directory,
      },
      stdout: "inherit",
      stderr: "inherit",
    },
  )

  process.exitCode = await child.exited
} finally {
  await rm(directory, { recursive: true, force: true })
}
