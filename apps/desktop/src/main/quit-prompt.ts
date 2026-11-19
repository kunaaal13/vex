import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { app } from "electron"
import { z } from "zod"

/** Whether quitting asks first; "Don't ask again" turns it off for good, Settings turns it back on. */
const QuitPrefs = z.object({ askOnQuit: z.boolean() })

function prefsFile(): string {
  return join(app.getPath("userData"), "quit-prefs.json")
}

/** Whether to ask before quitting; asks when nothing is saved or the file cannot be read. */
export function asksOnQuit(): boolean {
  try {
    return QuitPrefs.parse(JSON.parse(readFileSync(prefsFile(), "utf8"))).askOnQuit
  } catch {
    return true
  }
}

/** Remembers whether quitting asks first, from Settings or the quit dialog's "Don't ask again". */
export function setAsksOnQuit(asks: boolean): void {
  try {
    writeFileSync(prefsFile(), JSON.stringify({ askOnQuit: asks }))
  } catch {
    // Unwritable data folder: the choice only lasts this run.
  }
}
