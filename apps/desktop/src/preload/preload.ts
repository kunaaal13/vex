/**
 * The main window's preload: puts a small, typed bridge on `window.kriyabotDesktop`. It runs
 * sandboxed and bundled to CommonJS; every call is checked again in the main process.
 */
import {
  DESKTOP_API_ARG,
  DESKTOP_CHANNELS,
  type DesktopBridge,
  type DesktopFindResult,
  type DesktopQuitRequest,
  type DesktopRunnerStatus,
  type DesktopUpdate,
} from "@vex/core/protocol/desktop"
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron"

/** Vex's API origin, handed over by the main process as a command-line argument. */
const apiOrigin =
  process.argv.find((arg) => arg.startsWith(DESKTOP_API_ARG))?.slice(DESKTOP_API_ARG.length) ?? ""

const bridge: DesktopBridge = {
  platform: process.platform,
  version: process.env.VEX_DESKTOP_VERSION ?? "",
  apiOrigin,
  setTheme: (theme) => ipcRenderer.invoke(DESKTOP_CHANNELS.setTheme, theme),
  planUsage: () => ipcRenderer.invoke(DESKTOP_CHANNELS.planUsage),
  pickFolder: () => ipcRenderer.invoke(DESKTOP_CHANNELS.pickFolder),
  openExternal: (url: string) => ipcRenderer.invoke(DESKTOP_CHANNELS.openExternal, url),
  setBadge: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.setBadge, { count: input.count }),
  setWindowBlur: (input) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.setWindowBlur, { radius: input.radius }),
  notify: (notice) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.notify, {
      title: notice.title,
      body: notice.body,
      path: notice.path,
      tag: notice.tag,
    }),
  onNavigate: (listener) => {
    const forward = (_event: IpcRendererEvent, path: string) => listener(path)

    ipcRenderer.on(DESKTOP_CHANNELS.navigate, forward)

    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.navigate, forward)
  },
  runner: {
    status: () => ipcRenderer.invoke(DESKTOP_CHANNELS.runnerStatus),
    pair: (input) =>
      ipcRenderer.invoke(DESKTOP_CHANNELS.runnerPair, { pairToken: input.pairToken }),
    unpair: () => ipcRenderer.invoke(DESKTOP_CHANNELS.runnerUnpair),
    onStatus: (listener) => {
      // Only the status reaches the page, never the IPC event (it carries `sender`).
      const forward = (_event: IpcRendererEvent, status: DesktopRunnerStatus) => listener(status)

      ipcRenderer.on(DESKTOP_CHANNELS.runnerStatusChanged, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.runnerStatusChanged, forward)
    },
  },
  update: {
    ready: () => ipcRenderer.invoke(DESKTOP_CHANNELS.updateStatus),
    onReady: (listener) => {
      const forward = (_event: IpcRendererEvent, update: DesktopUpdate) => listener(update)

      ipcRenderer.on(DESKTOP_CHANNELS.updateReady, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.updateReady, forward)
    },
    restart: () => ipcRenderer.invoke(DESKTOP_CHANNELS.updateRestart),
  },
  quit: {
    onRequest: (listener) => {
      const forward = (_event: IpcRendererEvent, request: DesktopQuitRequest) => listener(request)

      ipcRenderer.on(DESKTOP_CHANNELS.quitRequest, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.quitRequest, forward)
    },
    pending: () => ipcRenderer.invoke(DESKTOP_CHANNELS.quitPending),
    onWithdrawn: (listener) => {
      const forward = (_event: IpcRendererEvent, id: string) => listener(id)

      ipcRenderer.on(DESKTOP_CHANNELS.quitWithdrawn, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.quitWithdrawn, forward)
    },
    answer: (answer) =>
      ipcRenderer.invoke(DESKTOP_CHANNELS.quitAnswer, { id: answer.id, quit: answer.quit }),
    asks: () => ipcRenderer.invoke(DESKTOP_CHANNELS.quitAsks),
    setAsks: (asks: boolean) => ipcRenderer.invoke(DESKTOP_CHANNELS.quitSetAsks, asks),
  },
  accessibility: {
    read: () => ipcRenderer.invoke(DESKTOP_CHANNELS.accessibility),
    onChange: (listener) => {
      const forward = (_event: IpcRendererEvent, enabled: boolean) => listener(enabled)

      ipcRenderer.on(DESKTOP_CHANNELS.accessibilityChanged, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.accessibilityChanged, forward)
    },
  },
  find: {
    start: (input) =>
      ipcRenderer.invoke(DESKTOP_CHANNELS.find, {
        text: input.text,
        findNext: input.findNext,
        forward: input.forward,
      }),
    stop: () => ipcRenderer.invoke(DESKTOP_CHANNELS.stopFind),
    onResult: (listener) => {
      const forward = (_event: IpcRendererEvent, result: DesktopFindResult) => listener(result)

      ipcRenderer.on(DESKTOP_CHANNELS.foundInPage, forward)

      return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.foundInPage, forward)
    },
  },
}

contextBridge.exposeInMainWorld("kriyabotDesktop", bridge)

/** Marks <html> so the page's CSS can make room for the macOS traffic lights. */
function markDocument(): void {
  document.documentElement.dataset["desktop"] = process.platform
}

if (document.documentElement) markDocument()
else document.addEventListener("DOMContentLoaded", markDocument, { once: true })
