import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { app } from "electron"
import { z } from "zod"

/** Whether quitting asks first; the "Don't ask again" box turns it off for good. */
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

/** Stops asking before quitting (the user ticked "Don't ask again"). */
export function stopAskingOnQuit(): void {
  try {
    writeFileSync(prefsFile(), JSON.stringify({ askOnQuit: false }))
  } catch {
    // Unwritable data folder: the box only lasts this run.
  }
}
