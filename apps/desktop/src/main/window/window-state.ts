import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { app, type BrowserWindow, type Rectangle, screen } from "electron"
import { z } from "zod"

const WindowState = z.object({
  bounds: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  maximized: z.boolean(),
})

type WindowState = z.infer<typeof WindowState>

/** The size a first window opens at. */
const DEFAULT_SIZE = { width: 1280, height: 860 }

function stateFile(): string {
  return join(app.getPath("userData"), "window-state.json")
}

/** Whether `bounds` still overlaps a connected display (a monitor may have been unplugged). */
function onScreen(bounds: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea }) => {
    const overlapX = bounds.x < workArea.x + workArea.width && bounds.x + bounds.width > workArea.x

    const overlapY =
      bounds.y < workArea.y + workArea.height && bounds.y + bounds.height > workArea.y

    return overlapX && overlapY
  })
}

/** The size, place and maximized flag a new window opens with. */
export interface RestoredWindowState {
  bounds: Partial<Rectangle>
  maximized: boolean
}

/** Where the window was last time, if that is still on a screen; else a default size. */
export function restoreWindowState(): RestoredWindowState {
  try {
    const saved = WindowState.parse(JSON.parse(readFileSync(stateFile(), "utf8")))

    if (onScreen(saved.bounds)) return saved
  } catch {
    // No saved state yet, or it is unreadable: start fresh.
  }

  return { bounds: DEFAULT_SIZE, maximized: false }
}

/** Saves the window's size and place (its un-maximized bounds) for the next launch. */
export function saveWindowState(window: BrowserWindow): void {
  const state: WindowState = { bounds: window.getNormalBounds(), maximized: window.isMaximized() }

  try {
    writeFileSync(stateFile(), JSON.stringify(state))
  } catch {
    // Losing the window's place is not worth an error.
  }
}
