import { spawn } from "node:child_process"
import { join } from "node:path"
import { createInterface } from "node:readline"

import type { RunnerLog } from "@vex/runner/log"
import {
  app,
  type BrowserWindow,
  nativeImage,
  nativeTheme,
  screen,
  systemPreferences,
} from "electron"
import { MODE_FRAMES, resolvePreset, type Dot } from "thinking-orbs/engine"

import { createIconPhase } from "./icon-phase"
import { orbIcon } from "./orb-icon"

interface DockHover {
  start: (callback: (hovering: boolean) => void) => boolean
  frame: (dots: Float32Array, dark: boolean) => void
}

function loadDockHover(log: RunnerLog): DockHover | null {
  try {
    const module: { exports: Partial<DockHover> } = { exports: {} }

    process.dlopen(module, join(import.meta.dirname, "dock-hover.node"))

    const { start, frame } = module.exports

    if (!start || !frame) return null

    return { start, frame }
  } catch (cause) {
    log.info(`Dock animation unavailable: ${String(cause)}`)

    return null
  }
}

function watchWindowsTaskbar(onHover: (hovering: boolean) => void, log: RunnerLog): void {
  if (process.arch !== "x64" && process.arch !== "arm64") return

  const directory = app.isPackaged
    ? join(process.resourcesPath, "app.asar.unpacked")
    : import.meta.dirname
  const executable = join(directory, "windows", `dock-hover-${process.arch}.exe`)
  const child = spawn(executable, [String(process.pid)], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  })
  const lines = createInterface({ input: child.stdout })

  lines.on("line", (line) => {
    if (line === "1") onHover(true)
    else if (line === "0") onHover(false)
  })
  child.on("error", (cause) => log.info(`Taskbar animation unavailable: ${cause.message}`))
  child.on("exit", () => onHover(false))
  app.on("will-quit", () => child.kill())
}

/** Shows the orb icon and follows the computer's appearance without polling. */
export function startAppIcon(window: BrowserWindow, log: RunnerLog): void {
  let dark = nativeTheme.shouldUseDarkColors
  let timer: ReturnType<typeof setTimeout> | undefined
  let hovering = false
  let animated = false
  const preset = resolvePreset("composing", 64)
  const opts = {
    ...preset.opts,
    rBase: (preset.opts.rBase ?? 0) * 1.22,
    rDepth: (preset.opts.rDepth ?? 0) * 1.22,
  }
  const frame = MODE_FRAMES[preset.mode]
  let present: ((dots: Dot[]) => void) | undefined
  const phase = createIconPhase(preset.speed)
  const update = () => {
    dark = nativeTheme.shouldUseDarkColors

    if (process.platform === "darwin") {
      // Vex can override nativeTheme; the Dock still follows the Mac's own appearance.
      dark = systemPreferences.getUserDefault("AppleInterfaceStyle", "string") === "Dark"
    } else if (process.platform === "win32") {
      dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI
    }

    if (present && animated && !systemPreferences.getAnimationSettings().prefersReducedMotion) {
      present(frame(64, phase.current(), opts).dots)

      return
    }

    const name = dark ? "vex-dark" : "vex-light"
    const image = nativeImage.createFromPath(join(import.meta.dirname, "app-icons", `${name}.png`))

    if (image.isEmpty()) {
      log.info(`App icon "${name}" is missing`)

      return
    }

    if (process.platform === "darwin") app.dock?.setIcon(image)
    else if (!window.isDestroyed()) window.setIcon(image)
  }

  update()

  const animate = (frequency: number) => {
    if (!hovering || !present || window.isDestroyed()) return

    if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
      animated = false
      phase.reset()
      update()

      return
    }

    animated = true
    const dots = frame(64, phase.advance(performance.now()), opts).dots

    present(dots)
    timer = setTimeout(() => animate(frequency), 1000 / frequency)
  }
  const onHover = (value: boolean) => {
    if (value === hovering || window.isDestroyed()) return

    hovering = value

    if (timer) clearTimeout(timer)

    timer = undefined

    if (hovering) {
      const frequency = Math.max(
        30,
        Math.min(
          240,
          screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).displayFrequency || 60,
        ),
      )

      animate(frequency)
    } else phase.pause()
  }

  window.once("closed", () => {
    hovering = false
    phase.pause()

    if (timer) clearTimeout(timer)
  })

  if (process.platform === "darwin") {
    systemPreferences.subscribeNotification("AppleInterfaceThemeChangedNotification", update)
    const dock = loadDockHover(log)

    if (!dock) return

    present = (dots) => {
      const values = new Float32Array(dots.length * 5)

      for (let i = 0; i < dots.length; i++) {
        const dot = dots[i]

        if (!dot) continue

        values.set([dot.x, dot.y, dot.r, dot.white, dot.a ?? 1], i * 5)
      }

      dock.frame(values, dark)
    }

    const startHover = () => {
      if (!systemPreferences.isTrustedAccessibilityClient(false)) return false

      return dock.start(onHover)
    }

    if (systemPreferences.isTrustedAccessibilityClient(true)) startHover()

    window.on("focus", startHover)
    systemPreferences.subscribeWorkspaceNotification(
      "NSWorkspaceDidLaunchApplicationNotification",
      () => {
        if (!systemPreferences.isTrustedAccessibilityClient(false)) return

        if (!startHover()) setTimeout(startHover, 2000)
      },
    )
  } else {
    nativeTheme.on("updated", update)

    if (process.platform === "win32") {
      present = (dots) => window.setIcon(orbIcon(dots, dark))
      watchWindowsTaskbar(onHover, log)
    }
  }
}
