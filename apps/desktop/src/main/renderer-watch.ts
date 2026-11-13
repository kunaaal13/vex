import type { RunnerLog } from "@kriyabot/runner/log"
import { app, type BrowserWindow, dialog } from "electron"

import { recoveryStep } from "./renderer-recovery"

/** Asks whether to reload a page that keeps crashing, or quit. */
async function askAfterCrashes(window: BrowserWindow): Promise<"reload" | "quit"> {
  const answer = await dialog.showMessageBox(window, {
    type: "error",
    buttons: ["Reload", "Quit"],
    defaultId: 0,
    cancelId: 0,
    message: "Kriyabot keeps closing unexpectedly.",
    detail: "Reload to try again. Bots running on this computer keep working either way.",
  })

  return answer.response === 0 ? "reload" : "quit"
}

/**
 * Keeps the main window's page alive: when its process crashes, reloads it after a short wait (up
 * to three times in a few minutes), then asks to reload or quit. A page that stops responding gets
 * a Wait / Reload prompt, closed by itself if the page recovers.
 */
export function watchRenderer(window: BrowserWindow, log: RunnerLog): void {
  const contents = window.webContents
  let crashes: number[] = []
  let hung: AbortController | null = null

  const reload = () => {
    if (window.isDestroyed()) return

    contents.reload()
  }

  contents.on("render-process-gone", (_event, details) => {
    log.error(`The page's process is gone: ${details.reason} (exit code ${details.exitCode})`)

    const step = recoveryStep({ reason: details.reason, crashes, now: Date.now() })

    if (step.kind === "ignore") return

    crashes = step.crashes

    if (step.kind === "reload") {
      setTimeout(reload, step.delayMs)

      return
    }

    void (async () => {
      const choice = await askAfterCrashes(window)

      if (choice === "quit") {
        app.quit()

        return
      }

      // The user chose to try again: a fresh budget of automatic reloads.
      crashes = []
      reload()
    })()
  })

  window.on("unresponsive", () => {
    log.error("The page stopped responding")

    if (hung) return

    const abort = new AbortController()

    hung = abort

    void (async () => {
      const answer = await dialog.showMessageBox(window, {
        type: "warning",
        buttons: ["Wait", "Reload"],
        defaultId: 0,
        cancelId: 0,
        message: "Kriyabot is not responding.",
        detail: "Wait for it to catch up, or reload the window.",
        signal: abort.signal,
      })

      if (hung === abort) hung = null

      // A page that recovered closes the prompt as if Wait was chosen.
      if (answer.response === 1) reload()
    })()
  })

  window.on("responsive", () => {
    if (!hung) return

    log.info("The page is responding again")
    hung.abort()
    hung = null
  })
}
