import type { DesktopRunnerStatus } from "@kriyabot/protocol/desktop"
import { app, Menu, nativeImage, Tray } from "electron"

import type { RunnerHost } from "./runner-host"

/** The tray's first line for each runner state. */
const STATE_LABEL: Record<DesktopRunnerStatus["state"], string> = {
  unpaired: "Runner: not set up",
  connecting: "Runner: connecting…",
  online: "Runner: online",
}

/** The tray line for a status, with the turns running now. */
function statusLabel(status: DesktopRunnerStatus): string {
  const turns = status.activeTurns

  if (turns === 0) return STATE_LABEL[status.state]

  return `${STATE_LABEL[status.state]} · ${turns} ${turns === 1 ? "turn" : "turns"} running`
}

/**
 * The menu-bar (macOS) or tray icon: shows the runner's state, reopens the window, toggles
 * opening at login, and quits. It keeps the app reachable while the window is closed.
 */
export function createTray(options: {
  icon: string
  runner: RunnerHost
  show: () => void
  openRunners: () => void
}): Tray {
  const { runner } = options
  const image = nativeImage.createFromPath(options.icon).resize({ width: 18, height: 18 })
  const tray = new Tray(image)

  const render = (status: DesktopRunnerStatus) => {
    const atLogin = app.getLoginItemSettings().openAtLogin

    tray.setToolTip(`Kriyabot · ${statusLabel(status)}`)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: statusLabel(status), enabled: false },
        { label: "Runner settings…", click: options.openRunners },
        { type: "separator" },
        { label: "Open Kriyabot", click: options.show },
        {
          label: "Open at login",
          type: "checkbox",
          checked: atLogin,
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
        },
        { type: "separator" },
        { label: "Quit Kriyabot", role: "quit" },
      ]),
    )
  }

  render(runner.status())
  runner.onStatus(render)

  return tray
}
