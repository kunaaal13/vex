// The Dock icon, picked in Settings → Appearance (macOS). The desktop app's main process owns
// the choice, so it is on the Dock before the page loads; the page asks for it and sets it.

import type { DesktopAppIcon } from "@vex/protocol/desktop"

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

/**
 * The icons to choose from; their PNGs live in `apps/desktop/build/app-icons`.
 *
 * `mono` leads because it is the default: the product is monochrome, so its icon is too. `noir`
 * follows as the dark counterpart. The two colour tiles are alternates for anyone who wants the
 * old orange back.
 */
export const APP_ICONS = {
  mono: { name: "Mono", image: mono },
  noir: { name: "Noir", image: noir },
  default: { name: "Orange", image: defaultIcon },
  daylight: { name: "Daylight", image: daylight },
} satisfies Record<DesktopAppIcon, AppIconLook>

/** Picker order: mono, noir, then the colour alternates. */
export const APP_ICON_ORDER: readonly DesktopAppIcon[] = ["mono", "noir", "default", "daylight"]

/** The icon shown until the user picks another. */
export const DEFAULT_APP_ICON: DesktopAppIcon = "mono"

let current: DesktopAppIcon = DEFAULT_APP_ICON
let asked = false

const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

/** The picked icon; the default until the app has answered. */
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
