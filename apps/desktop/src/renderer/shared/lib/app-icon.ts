// The Dock icon, picked in Settings → Appearance (macOS). The desktop app's main process owns
// the choice, so it is on the Dock before the page loads; the page asks for it and sets it.

import type { DesktopAppIcon } from "@kriyabot/protocol/desktop"

import daylight from "@/shared/assets/app-icons/daylight.svg"
import defaultIcon from "@/shared/assets/app-icons/default.svg"
import mono from "@/shared/assets/app-icons/mono.svg"
import noir from "@/shared/assets/app-icons/noir.svg"

import { desktopBridge } from "./desktop"

/** One Dock icon: its name in the picker and a preview image. */
export interface AppIconLook {
  name: string
  image: string
}

/** The icons to choose from, in picker order; their PNGs live in `apps/desktop/build/app-icons`. */
export const APP_ICONS = {
  default: { name: "Default", image: defaultIcon },
  daylight: { name: "Daylight", image: daylight },
  mono: { name: "Mono", image: mono },
  noir: { name: "Noir", image: noir },
} satisfies Record<DesktopAppIcon, AppIconLook>

let current: DesktopAppIcon = "default"
let asked = false

const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

/** The picked icon; `default` until the app has answered. */
export function currentAppIcon(): DesktopAppIcon {
  return current
}

/** Calls `listener` when the icon changes; the first subscriber asks the app once. */
export function subscribeAppIcon(listener: () => void): () => void {
  listeners.add(listener)

  const bridge = desktopBridge()?.appIcon

  if (bridge && !asked) {
    asked = true
    // A failed ask leaves the picker on Default; picking again still works.
    void bridge.current().then(
      (icon) => {
        current = icon
        notify()
      },
      () => {},
    )
  }

  return () => listeners.delete(listener)
}

/** Shows `icon` in the Dock, saved by the app for the next launch. */
export function chooseAppIcon(icon: DesktopAppIcon): void {
  current = icon
  notify()
  void desktopBridge()?.appIcon.set(icon)
}
