import {
  type BrowserWindow,
  clipboard,
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
} from "electron"

import { type ContextMenuEntry, contextMenuEntries, type EditRole } from "./context-menu-items"

const EDIT_LABEL: Record<EditRole, string> = {
  cut: "Cut",
  copy: "Copy",
  paste: "Paste",
  selectAll: "Select All",
}

/** Turns one menu entry into Electron's menu item, acting on `window`'s page. */
function menuItem(entry: ContextMenuEntry, window: BrowserWindow): MenuItemConstructorOptions {
  const contents = window.webContents

  if (entry.kind === "suggestion") {
    return { label: entry.word, click: () => contents.replaceMisspelling(entry.word) }
  }

  if (entry.kind === "no-suggestions") return { label: "No Guesses Found", enabled: false }

  if (entry.kind === "add-to-dictionary") {
    return {
      label: "Add to Dictionary",
      click: () => contents.session.addWordToSpellCheckerDictionary(entry.word),
    }
  }

  if (entry.kind === "copy-link") {
    return {
      label: "Copy Link",
      click: () => {
        void clipboard.writeText(entry.url)
      },
    }
  }

  if (entry.kind === "edit") {
    return { label: EDIT_LABEL[entry.role], role: entry.role, enabled: entry.enabled }
  }

  return { type: "separator" }
}

/**
 * Shows a native right-click menu on the window's page: spelling fixes, Copy Link and the edit
 * commands. Electron only asks when the page left the right-click alone, so the page's own
 * context menus (which cancel the event) never get a second, native one.
 */
export function attachContextMenu(window: BrowserWindow): void {
  window.webContents.on("context-menu", (_event, params: ContextMenuParams) => {
    const entries = contextMenuEntries(params)

    if (entries.length === 0) return

    const menu = Menu.buildFromTemplate(entries.map((entry) => menuItem(entry, window)))

    menu.popup({ window })
  })
}
