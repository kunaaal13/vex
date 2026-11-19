import { existsSync } from "node:fs"
import { join } from "node:path"

import type { DesktopUpdate } from "@vex/core/protocol/desktop"
import { errorMessage } from "@vex/core/shared/errors"
import type { RunnerLog } from "@vex/runner/log"
import { app } from "electron"

import { updateNotes } from "./update-notes"

/** The first check waits for startup to settle. */
const FIRST_CHECK_MS = 15_000

/** Later checks, while the app keeps running. */
const CHECK_EVERY_MS = 4 * 60 * 60_000

/** The app's updates: what has downloaded, and restarting into it. */
export interface AppUpdater {
  /** The update waiting to install, or null. */
  ready: () => DesktopUpdate | null
  /** Calls `listener` when an update has downloaded. */
  onReady: (listener: (update: DesktopUpdate) => void) => void
  /** Starts the app's usual quit, which asks first while bots work, marked to install the update. */
  restart: () => void
  /** Whether this quit restarts into the update, skipping only the idle quit prompt. */
  restarting: () => boolean
  /** The quit was called off (the user kept bots running): a later quit no longer relaunches. */
  cancelRestart: () => void
  /** Ends the quit: installs and relaunches when `restart` started it, else quits plainly. */
  finishQuit: () => void
  /** Starts checking for updates, once the window exists. */
  start: () => Promise<void>
}

/**
 * The app's updater. Once started, it checks GitHub Releases for a newer app (the feed
 * electron-builder's `publish` writes into the app) and downloads it in the background. The page
 * offers to restart into it; otherwise it installs on the next quit. Packaged builds only;
 * elsewhere nothing is ever ready.
 */
export function createUpdater(log: RunnerLog): AppUpdater {
  const listeners = new Set<(update: DesktopUpdate) => void>()
  let downloaded: DesktopUpdate | null = null
  let restarting = false
  /** Installs the downloaded update and relaunches; set once the feed is read. */
  let install: (() => void) | null = null

  const start = async () => {
    // A build made without a publish target (a local `--dir`) has no feed to read.
    const feed = join(process.resourcesPath, "app-update.yml")

    if (!app.isPackaged || !existsSync(feed)) return

    // Loaded here, not at the top of the bundle: the updater and its yaml/semver/fs-extra tree are
    // most of the main bundle, and nothing reads them before this check.
    const { autoUpdater } = await import("electron-updater")

    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowDowngrade = false
    autoUpdater.logger = { info: log.info, warn: log.info, error: log.error, debug: () => {} }

    autoUpdater.on("update-downloaded", (info) => {
      downloaded = { version: info.version, notes: updateNotes(info.releaseNotes) }
      log.info(`Update ${info.version} is ready to install`)

      for (const listener of listeners) listener(downloaded)
    })

    install = () => {
      try {
        autoUpdater.quitAndInstall(false, true)
      } catch (cause) {
        // Install-on-quit still applies the update; only the relaunch is lost.
        log.error(`Could not restart into the update: ${errorMessage(cause, "unknown error")}`)
        app.quit()
      }
    }

    const check = () => {
      autoUpdater.checkForUpdates().catch((cause: unknown) => {
        log.error(`Update check failed: ${errorMessage(cause, "unknown error")}`)
      })
    }

    setTimeout(check, FIRST_CHECK_MS).unref()
    setInterval(check, CHECK_EVERY_MS).unref()
  }

  const updater: AppUpdater = {
    ready: () => downloaded,
    onReady: (listener) => {
      listeners.add(listener)
    },
    restarting: () => restarting,
    restart: () => {
      if (!downloaded) return

      restarting = true
      app.quit()
    },
    cancelRestart: () => {
      restarting = false
    },
    finishQuit: () => {
      if (!restarting || !install) {
        app.quit()

        return
      }

      install()
    },
    start,
  }

  return updater
}
