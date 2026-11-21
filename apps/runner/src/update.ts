import { existsSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"

import { errorMessage } from "@vex/core/utils/errors"
import type { RunnerHandle } from "@vex/runner/runner"

const INSTALL_DIR = join(homedir(), ".vex", "runner")
const DISABLED = join(INSTALL_DIR, "no-auto-update")
const RELEASE_ID = /^[0-9a-f]{64}$/
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000
const RETRY_INTERVAL_MS = 15 * 60 * 1000

/** Packaged releases run from their immutable directory. Source checkouts opt out. */
export function releaseId(entry: string | undefined = process.argv[1]): string | null {
  if (!entry) return null

  const directory = dirname(entry)
  const digest = basename(directory)

  return dirname(directory) === INSTALL_DIR && RELEASE_ID.test(digest) ? digest : null
}

function selectedRelease(): string | null {
  try {
    const selected = readlinkSync(join(INSTALL_DIR, "current"))

    return RELEASE_ID.test(selected) ? selected : null
  } catch {
    return null
  }
}

async function stageRelease(url: string, release: string, quiet: boolean): Promise<void> {
  // Use the paired server selected at install and the same lock, checksum and staging as install.sh.
  const origin = new URL(url).origin
  const installer = join(INSTALL_DIR, release, "install.sh")
  const child = Bun.spawn(["/bin/bash", installer, origin, "--update-only"], {
    stdout: quiet ? "ignore" : "inherit",
    stderr: quiet ? "ignore" : "inherit",
  })

  if ((await child.exited) !== 0) throw new Error("Could not update the Vex runner. Try again.")
}

export async function updateRunner(url: string, args: string[]): Promise<void> {
  const release = releaseId()

  if (!release) throw new Error("Use the Vex installer to upgrade this runner.")

  if (!args.length) {
    await stageRelease(url, release, false)
  } else if (args.length === 1 && args[0] === "--disable-auto") {
    writeFileSync(DISABLED, "", { mode: 0o600 })
    console.log("Automatic Vex updates are off.")
  } else if (args.length === 1 && args[0] === "--enable-auto") {
    rmSync(DISABLED, { force: true })
    console.log("Automatic Vex updates are on.")
  } else {
    throw new Error("Usage: vex update [--enable-auto|--disable-auto]")
  }
}

export function watchRunnerUpdates(runner: RunnerHandle, url: string): () => void {
  if (process.platform === "win32") return () => {}

  const running = releaseId()

  if (!running) return () => {}

  let checking = false
  let nextCheck = 0
  const timer = setInterval(() => {
    if (checking) return

    const selected = selectedRelease()

    if (selected && selected !== running) {
      const stopped = runner.stopWhenIdle()

      if (!stopped) return

      clearInterval(timer)
      // The service manager or terminal launcher starts the selected release. A failed graceful
      // stop must not strand the staged update: the next start sweeps any adapter left behind.
      void stopped
        .catch((cause: unknown) => {
          console.error(errorMessage(cause, "Could not stop the Vex runner before updating"))
        })
        .then(() => process.exit(75))

      return
    }

    if (existsSync(DISABLED) || Date.now() < nextCheck) return

    checking = true
    nextCheck = Date.now() + UPDATE_INTERVAL_MS + Math.random() * 30 * 60 * 1000
    void stageRelease(url, running, true)
      .catch(() => {
        nextCheck = Date.now() + RETRY_INTERVAL_MS
        console.error("Could not check for a Vex runner update. Will retry.")
      })
      .finally(() => {
        checking = false
      })
  }, 5_000).unref()

  return () => clearInterval(timer)
}
