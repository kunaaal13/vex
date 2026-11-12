import { existsSync } from "node:fs"
import { join } from "node:path"

import type { RunnerLog } from "@kriyabot/runner/log"
import { errorMessage } from "@kriyabot/shared/errors"
import { app } from "electron"
import electronUpdater from "electron-updater"

/** The first check waits for startup to settle. */
const FIRST_CHECK_MS = 15_000

/** Later checks, while the app keeps running. */
const CHECK_EVERY_MS = 4 * 60 * 60_000

/**
 * Checks GitHub Releases for a newer app (the feed electron-builder's `publish` writes into the
 * app), downloads it in the background, and installs it on the next quit. Packaged builds only.
 */
export function startUpdater(log: RunnerLog): void {
  // A build made without a publish target (a local `--dir`) has no feed to read.
  const feed = join(process.resourcesPath, "app-update.yml")

  if (!app.isPackaged || !existsSync(feed)) return

  const { autoUpdater } = electronUpdater

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = { info: log.info, warn: log.info, error: log.error, debug: () => {} }

  const check = () => {
    autoUpdater.checkForUpdates().catch((cause: unknown) => {
      log.error(`Update check failed: ${errorMessage(cause, "unknown error")}`)
    })
  }

  setTimeout(check, FIRST_CHECK_MS).unref()
  setInterval(check, CHECK_EVERY_MS).unref()
}
