import { desktopBridge } from "./desktop"

let registration: Promise<ServiceWorkerRegistration | undefined> | undefined

export function registerPwa(): Promise<ServiceWorkerRegistration | undefined> {
  const browser = globalThis.window

  if (!browser?.isSecureContext || !("serviceWorker" in browser.navigator) || desktopBridge())
    return Promise.resolve(undefined)

  registration ??= browser.navigator.serviceWorker.register("/sw.js").catch(() => {
    registration = undefined

    return undefined
  })

  return registration
}
