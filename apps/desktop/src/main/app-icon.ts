import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { DesktopAppIcon } from "@kriyabot/protocol/desktop"
import type { RunnerLog } from "@kriyabot/runner/log"
import { app, nativeImage } from "electron"
import { z } from "zod"

/** The saved Dock icon choice, in the app's data folder. */
const AppIconPrefs = z.object({ icon: DesktopAppIcon })

function prefsFile(): string {
  return join(app.getPath("userData"), "app-icon.json")
}

/** The picked Dock icon; `default` when nothing is saved or the file cannot be read. */
export function savedAppIcon(): DesktopAppIcon {
  try {
    return AppIconPrefs.parse(JSON.parse(readFileSync(prefsFile(), "utf8"))).icon
  } catch {
    return "default"
  }
}

/**
 * Shows `icon` in the Dock (macOS). The PNGs are copied beside `main.js` by `scripts/build.ts`
 * from `build/app-icons`. macOS keeps the bundle's own icon while the app is not running.
 */
export function showAppIcon(icon: DesktopAppIcon, log: RunnerLog): void {
  if (process.platform !== "darwin" || !app.dock) return

  const image = nativeImage.createFromPath(join(import.meta.dirname, "app-icons", `${icon}.png`))

  if (image.isEmpty()) {
    log.info(`App icon "${icon}" is missing; the Dock keeps its current icon`)

    return
  }

  app.dock.setIcon(image)
}

/** Shows `icon` in the Dock and saves it for the next launch. */
export function chooseAppIcon(icon: DesktopAppIcon, log: RunnerLog): void {
  showAppIcon(icon, log)

  try {
    writeFileSync(prefsFile(), JSON.stringify({ icon }))
  } catch {
    // Unwritable data folder: the icon only lasts this run.
  }
}
