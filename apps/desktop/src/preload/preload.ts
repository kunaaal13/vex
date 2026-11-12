/**
 * The main window's preload: puts a small, typed bridge on `window.kriyabotDesktop`. It runs
 * sandboxed and bundled to CommonJS; every call is checked again in the main process.
 */
import {
  DESKTOP_CHANNELS,
  type DesktopBridge,
  type DesktopRunnerStatus,
  type PairDesktopRunnerInput,
} from "@kriyabot/protocol/desktop"
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron"

const bridge: DesktopBridge = {
  platform: process.platform,
  version: process.env.KRIYABOT_DESKTOP_VERSION ?? "",
  runner: {
    status: () => ipcRenderer.invoke(DESKTOP_CHANNELS.runnerStatus),
    pair: (input: PairDesktopRunnerInput) =>
      ipcRenderer.invoke(DESKTOP_CHANNELS.runnerPair, { pairToken: input.pairToken }),
    unpair: () => ipcRenderer.invoke(DESKTOP_CHANNELS.runnerUnpair),
    onStatus: (listener) => {
      // Only the status reaches the page, never the IPC event (it carries `sender`).
      const forward = (_event: IpcRendererEvent, status: DesktopRunnerStatus) => listener(status)

      ipcRenderer.on(DESKTOP_CHANNELS.runnerStatusChanged, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.runnerStatusChanged, forward)
    },
  },
}

contextBridge.exposeInMainWorld("kriyabotDesktop", bridge)

/** Marks <html> so the web app's CSS can make room for the macOS traffic lights. */
function markDocument(): void {
  document.documentElement.dataset["desktop"] = process.platform
}

if (document.documentElement) markDocument()
else document.addEventListener("DOMContentLoaded", markDocument, { once: true })
