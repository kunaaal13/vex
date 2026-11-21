import { isPageUrl } from "./window/urls"

/**
 * Who may talk to the main process over IPC, and who it may push to: only the main window's top
 * frame while it shows the app's own page. Child windows, iframes (bot-rendered views) and any
 * other page get nothing. Pure: the Electron types are narrowed to what the checks read.
 */

/** A frame, by the address it shows. */
interface Frame {
  readonly url: string
}

/** An IPC call's sender, as `IpcMainInvokeEvent` describes it. */
export interface IpcSender {
  readonly sender: { readonly id: number }
  readonly senderFrame: Frame | null
}

/** The main window's page, as `BrowserWindow.webContents` describes it. */
export interface MainPage {
  readonly id: number
  readonly mainFrame: Frame
  isDestroyed: () => boolean
  getURL: () => string
}

/** Whether a call came from the main window's top frame while it shows the app's own page. */
export function trustedSender(event: IpcSender, main: MainPage | null | undefined): boolean {
  const frame = event.senderFrame

  if (!main || !frame) return false

  const sameWindow = event.sender.id === main.id
  const topFrame = frame === main.mainFrame

  return sameWindow && topFrame && isPageUrl(frame.url)
}

/**
 * The main window's page when a push (runner status, a ready update) may go to it: alive and
 * showing the app's own page, never a page it was navigated or redirected to.
 */
export function pushTarget<Page extends MainPage>(main: Page | null | undefined): Page | null {
  if (!main || main.isDestroyed()) return null

  return isPageUrl(main.getURL()) ? main : null
}
