/**
 * The screenshot harness's Electron process, in two modes that `scripts/shots.ts` calls one after
 * the other.
 *
 * `capture` serves one revision's built page through the app's own `app://vex` handler, walks
 * `SHOT_ROUTES` in both appearances at both viewports in a hidden offscreen window with that
 * revision's preload, and writes a PNG and a measurement per screen. `compose` pairs the two
 * revisions' captures into one contact sheet per screen and viewport, and a difference list
 * between them.
 *
 * Both modes report rather than throw: a screen that fails to load, logs a console error, comes
 * back blank, or misses the column, gutter, overflow, clipping or contrast its route declares
 * fails the run, and the process exits 1 so a caller can gate on it.
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { RunnerLog } from "@vex/runner/log"
import { app, BrowserWindow, ipcMain, type NativeImage, nativeImage, nativeTheme } from "electron"
import { z } from "zod"

import { SessionToken } from "../main/credentials/session-token"
import { handlePageProtocol, registerPageScheme } from "../main/window/app-protocol"
import { PAGE_ORIGIN } from "../main/window/urls"
import { clickRoute, pressRoute } from "./click"
import { startFixtureApi, type FixtureApi } from "./fixture-api"
import { MEASURE } from "./measure"
import { ALL_SHOT_ROUTES, SHOT_ROUTES, WITHHELD, type ShotRoute } from "./routes"
import { Reading, Shot, VIEWPORTS, type Viewport } from "./shot"

/** The two appearances every route is captured in, as `nativeTheme.themeSource` values. */
const APPEARANCES = ["light", "dark"] as const

/** The two window widths every route is captured at, wide first. */
const ORDER: Viewport[] = ["wide", "narrow"]

/** How long a route gets to paint its content after its first frame. */
const SETTLE_MS = 450

/** How long a clicked control gets to land before the screen is measured. */
const ACT_MS = 350

/** How long the engine gets to take a new appearance before a page is allowed to read it. */
const THEME_MS = 250

/** How long the injected measuring script may run before the route counts as stalled. */
const MEASURE_MS = 5_000

/** How long a route's page gets to load before it counts as a failed screen. */
const LOAD_MS = 30_000

/** Distinct colours a page needs before it is a screen rather than an empty sheet. */
const MIN_COLOURS = 8

/** How far one channel has to move before two captures count that pixel as different. */
const PIXEL_TOLERANCE = 8

/** A pixel difference below this share is never reported, whatever the screen's own noise is. */
const DIFFERENCE_FLOOR = 0.003

/** A changed region is a run of this many CSS pixels across that changed together. */
const REGION_CELL = 24

/** The share of a cell's pixels that has to change for the cell to count as changed. */
const REGION_CELL_SHARE = 0.15

/** The most moved controls the report names on one screen. */
const MOVED_LIMIT = 6

/**
 * Which harness wrote a side's files: the measuring script and the screens it walked. Compose
 * refuses side files that do not carry the stamp it is running with, so a report can never be
 * built from measurements taken by a different script.
 */
const STAMP = createHash("sha256")
  .update(MEASURE)
  // Every screen the table knows, not the ones this run was narrowed to: a side that declared a
  // screen gone would otherwise be stamped differently from the pair it belongs to.
  .update(ALL_SHOT_ROUTES.map((route) => `${route.name}:${route.path}`).join("|"))
  .digest("hex")
  .slice(0, 12)

/** One contact sheet's tile per viewport, at the capture's own size for the narrow one. */
const TILES: Record<Viewport, { width: number; height: number }> = {
  wide: { width: 620, height: 436 },
  narrow: { width: 420, height: 900 },
}

/** Keeps the app's own page, sandbox and preload; only the appearance and size are the harness's. */
function shotWindow(apiOrigin: string | null, preload: string | null): BrowserWindow {
  return new BrowserWindow({
    ...VIEWPORTS.wide,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#101010" : "#ffffff",
    webPreferences: {
      ...(preload ? { preload } : {}),
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      // A hidden window is backgrounded by Chromium; a route that animates would not settle.
      backgroundThrottling: false,
      ...(apiOrigin ? { additionalArguments: [`--kriyabot-api=${apiOrigin}`] } : {}),
    },
  })
}

/** The preload's bridge, answered as the app answers it; no runner, plan or updater is involved. */
function answerBridge(): void {
  for (const channel of [
    "kriyabot:set-theme",
    "kriyabot:set-badge",
    "kriyabot:set-window-blur",
    "kriyabot:notify",
  ]) {
    ipcMain.handle(channel, () => undefined)
  }

  ipcMain.handle("kriyabot:runner-status", () => ({
    state: "unpaired",
    runnerId: null,
    name: null,
    activeTurns: 0,
    notice: null,
  }))
  ipcMain.handle("kriyabot:plan-usage", () => [])
  ipcMain.handle("kriyabot:update-status", () => null)
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * A screen whose markup is not a route of the app: the server's own pages, answered by that
 * revision's `pages` app, or the window's can't-load page, taken from that revision's string.
 * Both are read from `sourceDir`, which is the checkout being captured, so a before side shows
 * the older page rather than the harness's own.
 */
function offlinePage(route: ShotRoute, sourceDir: string): string {
  // Rendered by Bun, not by this process: the page modules are TypeScript with workspace imports,
  // and Electron's own loader cannot execute either. One short run per capture, which is cheaper
  // than a second copy of those modules here.
  const program =
    route.source === "page"
      ? `const { pages } = await import(${JSON.stringify(join(sourceDir, "apps", "api", "server", "pages.ts"))})
         const answer = await pages.request(${JSON.stringify(route.path)})
         if (!answer.ok) { console.error(answer.status); process.exit(1) }
         process.stdout.write(await answer.text())`
      : `const { unreachablePageUrl } = await import(${JSON.stringify(join(sourceDir, "apps", "desktop", "src", "main", "window", "unreachable-page.ts"))})
         process.stdout.write(unreachablePageUrl({ detail: "The window could not load its page." }))`

  const html = execFileSync("bun", ["--eval", program], {
    cwd: sourceDir,
    encoding: "utf8",
    timeout: 30_000,
  })

  return html.startsWith("data:text/html")
    ? html
    : `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/** Runs the measuring script, or null when the page never answered it. */
async function read(window: BrowserWindow): Promise<Reading | null> {
  const script = window.webContents.executeJavaScript(MEASURE).catch(() => null)

  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), MEASURE_MS))
  const measured = await Promise.race([script, timeout])

  if (measured === null) return null

  const parsed = Reading.safeParse(measured)

  if (!parsed.success)
    console.error("READING rejected", JSON.stringify(parsed.error.issues).slice(0, 700))

  return parsed.success ? parsed.data : null
}

/** Whether the image shows one flat colour, which means the route painted nothing. */
function isBlank(image: NativeImage): boolean {
  const bitmap = image.toBitmap()
  const colours = new Set<number>()

  for (let index = 0; index < bitmap.length; index += 4) {
    colours.add(bitmap.readUInt32LE(index))

    if (colours.size >= MIN_COLOURS) return false
  }

  return true
}

/** The appearance the image shows, from the average brightness of its pixels. */
function shownScheme(image: NativeImage): "light" | "dark" {
  const bitmap = image.toBitmap()
  let brightness = 0

  for (let index = 0; index < bitmap.length; index += 4) {
    brightness += bitmap[index] ?? 0
  }

  return brightness / (bitmap.length / 4) < 128 ? "dark" : "light"
}

/** Whether two pixels differ by more than the tolerance, on any channel. */
function pixelDiffers(ours: Buffer, theirs: Buffer, index: number): boolean {
  return (
    Math.abs((ours[index] ?? 0) - (theirs[index] ?? 0)) > PIXEL_TOLERANCE ||
    Math.abs((ours[index + 1] ?? 0) - (theirs[index + 1] ?? 0)) > PIXEL_TOLERANCE ||
    Math.abs((ours[index + 2] ?? 0) - (theirs[index + 2] ?? 0)) > PIXEL_TOLERANCE
  )
}

/** The share of pixels that differ between two captures of the same screen, 0 to 1. */
function changedShare(before: NativeImage, after: NativeImage): number {
  if (before.isEmpty() || after.isEmpty()) return 1

  const ours = before.toBitmap()
  const theirs = after.toBitmap()

  if (ours.length !== theirs.length) return 1

  let changed = 0

  for (let index = 0; index < ours.length; index += 4) {
    if (pixelDiffers(ours, theirs, index)) changed += 1
  }

  return changed / (ours.length / 4)
}

/** One area of the image where something changed. */
interface Region {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Where two captures differ, as a few boxes: the image is cut into cells, a cell that moved enough
 * counts, and neighbouring cells merge into one run, so a report names the corner that changed
 * rather than reporting the whole screen as one number.
 */
function changedRegions(before: NativeImage, after: NativeImage): Region[] {
  if (before.isEmpty() || after.isEmpty()) return []

  const size = before.getSize()
  const ours = before.toBitmap()
  const theirs = after.toBitmap()

  if (ours.length !== theirs.length) return []

  const columns = Math.ceil(size.width / REGION_CELL)
  const rows = Math.ceil(size.height / REGION_CELL)
  const runs: { left: number; right: number; top: number; bottom: number }[] = []

  for (let row = 0; row < rows; row += 1) {
    let open: { left: number; right: number } | null = null

    for (let column = 0; column <= columns; column += 1) {
      let changed = 0
      let total = 0

      if (column < columns) {
        const x0 = column * REGION_CELL
        const y0 = row * REGION_CELL
        const x1 = Math.min(x0 + REGION_CELL, size.width)
        const y1 = Math.min(y0 + REGION_CELL, size.height)

        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            total += 1

            if (pixelDiffers(ours, theirs, (y * size.width + x) * 4)) changed += 1
          }
        }
      }

      const hot = total > 0 && changed / total >= REGION_CELL_SHARE

      if (hot && open) open.right = column
      else if (hot) open = { left: column, right: column }
      else if (open) {
        const above = runs.find(
          (run) => run.bottom === row - 1 && run.left === open?.left && run.right === open?.right,
        )

        if (above) above.bottom = row
        else runs.push({ ...open, top: row, bottom: row })

        open = null
      }
    }
  }

  return runs.slice(0, 6).map((run) => ({
    x: run.left * REGION_CELL,
    y: run.top * REGION_CELL,
    width: Math.min((run.right - run.left + 1) * REGION_CELL, size.width - run.left * REGION_CELL),
    height: Math.min((run.bottom - run.top + 1) * REGION_CELL, size.height - run.top * REGION_CELL),
  }))
}

/** What the screen's numbers say about the route's declared expectations. */
/** Room a declared scroller may grow by before it is a different page, in CSS pixels. */
const SCROLL_SLACK = 24

/** How long to wait for an entrance to finish before measuring anyway. */
const ANIMATION_MS = 4_000

/** Waits until nothing on the page is animating, so a capture is a picture of the screen. */
const SETTLE_ANIMATIONS = `
  new Promise((resolve) => {
    const started = performance.now()
    let still = 0
    const step = () => {
      // A loop never ends, so waiting on it would be waiting forever; a transition has an end.
      const running = document.getAnimations().filter((animation) => {
        const timing = animation.effect && animation.effect.getComputedTiming()
        return animation.playState === "running" && (!timing || Number.isFinite(timing.iterations))
      })
      still = running.length
      if (still === 0 || performance.now() - started > ${ANIMATION_MS}) resolve(still)
      else requestAnimationFrame(step)
    }
    step()
  })
`

/** The WCAG channel curve, for reading ink out of the frame's own pixels. */
const channel = (value: number) => {
  const scaled = value / 255

  return scaled <= 0.03928 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4)
}

/**
 * How much of the ink each text box owes actually reached the frame. A box measured while its text
 * is fading in paints part of its colour, and an antialiased glyph still reaches full ink in its
 * darkest pixel, so the darkest pixel against the box's own background is the number.
 */
function inkCoverage(image: Electron.NativeImage, reading: Reading, viewport: Viewport) {
  const { width: pixels, height: rows } = image.getSize()
  const bitmap = image.toBitmap()
  const scale = pixels / VIEWPORTS[viewport].width
  const measured: { text: string; coverage: number }[] = []

  for (const box of reading.ink) {
    if (box.ink < 0.05) continue

    const left = Math.max(0, Math.round(box.x * scale))
    const top = Math.max(0, Math.round(box.y * scale))
    const right = Math.min(pixels, Math.round((box.x + box.width) * scale))
    const bottom = Math.min(rows, Math.round((box.y + box.height) * scale))

    if (right - left < 2 || bottom - top < 2) continue

    const shades: number[] = []

    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const at = (y * pixels + x) * 4

        shades.push(
          0.2126 * channel(bitmap[at + 2] ?? 0) +
            0.7152 * channel(bitmap[at + 1] ?? 0) +
            0.0722 * channel(bitmap[at] ?? 0),
        )
      }
    }

    if (shades.length === 0) continue

    const sorted = shades.toSorted((one, two) => one - two)
    const background = sorted[Math.floor(sorted.length / 2)] ?? 0
    const darkest = sorted[0] ?? 0
    const lightest = sorted[sorted.length - 1] ?? 0
    const reached = box.ink > 0 ? background - darkest : lightest - background

    measured.push({ text: box.text.slice(0, 40), coverage: Number((reached / box.ink).toFixed(2)) })
  }

  return measured
}

/** The one text box that painted least of its promised ink, or null when nothing was measured. */
function faintest(measured: readonly { text: string; coverage: number }[]) {
  return measured.reduce<{ text: string; coverage: number } | null>(
    (worst, one) => (worst === null || one.coverage < worst.coverage ? one : worst),
    null,
  )
}

function breaches(route: ShotRoute, viewport: Viewport, reading: Reading): string[] {
  const lines: string[] = []
  const declared = route.expect.column?.[viewport] ?? null

  if (declared) {
    if (!reading.column) lines.push("no content column to measure")
    else {
      const { width, gutterLeft, gutterRight } = reading.column

      if (Math.abs(width - declared.width) > 1)
        lines.push(`column ${width}, expected ${declared.width}`)

      if (Math.abs(gutterLeft - declared.gutterLeft) > 1)
        lines.push(`left gutter ${gutterLeft}, expected ${declared.gutterLeft}`)

      if (Math.abs(gutterRight - declared.gutterRight) > 1)
        lines.push(`right gutter ${gutterRight}, expected ${declared.gutterRight}`)
    }
  }

  if (reading.overflow) lines.push("the document scrolls sideways")

  // A page taller than its window is only fine for a screen the design expects to scroll, and a
  // screen that does scroll declares how far its content reaches.
  if (route.expect.scrolls === false && reading.scroll?.scrolls) {
    lines.push(`the page is ${reading.scroll.room}px taller than its window`)
  }

  if (typeof route.expect.scrolls === "number") {
    const room = reading.scroll?.room ?? 0

    if (room > route.expect.scrolls + SCROLL_SLACK) {
      lines.push(`the page scrolls ${room}px, declared ${route.expect.scrolls}`)
    }
  }

  if (reading.clipped.length > route.expect.clipped)
    lines.push(`clipped ${reading.clipped.length}: ${reading.clipped[0] ?? ""}`)

  const under = reading.contrast.failures.filter((failure) => failure.ratio < route.expect.contrast)

  if (under.length > 0) {
    const worst = under.reduce((low, failure) => (failure.ratio < low.ratio ? failure : low))

    lines.push(
      `contrast ${worst.ratio} under ${route.expect.contrast} on ${worst.text} (${worst.color} on ${worst.background})`,
    )
  }

  return lines
}

/**
 * Captures one route in one appearance at one viewport, writing its PNG to `out`, and measures how
 * much the same screen varies between two captures of itself in the same load.
 */
async function capture(
  window: BrowserWindow,
  route: ShotRoute,
  appearance: (typeof APPEARANCES)[number],
  viewport: Viewport,
  out: string,
  side: string,
  sourceDir: string,
  fixture: FixtureApi,
): Promise<Shot> {
  const errors: string[] = []
  const add = (line: string) => {
    const text = line.slice(0, 300)

    if (!errors.includes(text)) errors.push(text)
  }

  const fromPage = (event: Electron.WebContentsConsoleMessageEventParams) => {
    if (event.level !== "error") return

    const where = event.sourceId
      ? ` (${event.sourceId.split("/").slice(-2).join("/")}:${event.lineNumber})`
      : ""

    add(`${event.message}${where}`)
  }

  const loadFailed = (_event: Electron.Event, code: number, description: string, url: string) => {
    if (code !== -3) add(`${url}: ${description} (${code})`)
  }

  window.webContents.on("console-message", fromPage)
  window.webContents.on("did-fail-load", loadFailed)
  // The scheme a seeded profile holds, opposite to the one the system is forced to. A page that
  // ignores it (sign-in, which has no account to have chosen one) still shows the system's.
  const opposite = appearance === "light" ? "dark" : "light"
  const expected = route.savedTheme === "wins" ? opposite : appearance

  nativeTheme.themeSource = appearance
  // The page draws its glass over this colour, so a saved scheme needs the backdrop of the scheme
  // it shows: the forced one would photograph a Light theme over Dark's.
  window.setBackgroundColor(expected === "dark" ? "#101010" : "#ffffff")
  window.setContentSize(VIEWPORTS[viewport].width, VIEWPORTS[viewport].height)
  // The page's first paint reads the scheme, and keeps the class it read; give the engine the
  // appearance before asking it to load anything.
  await wait(THEME_MS)

  try {
    try {
      const target = route.source ? offlinePage(route, sourceDir) : `${PAGE_ORIGIN}${route.path}`

      const load = () =>
        Promise.race([
          window.loadURL(target),
          new Promise((_resolve, reject) =>
            setTimeout(() => reject(new Error(`The page did not load in ${LOAD_MS} ms`)), LOAD_MS),
          ),
        ])

      if (route.firstFrame) fixture.setLag(route.firstFrame.delayMs, route.firstFrame.hold)

      await load()

      // A saved colour scheme in the profile outranks the system, so one screen's seed would
      // otherwise decide the appearance of every screen captured after it. A page answered from a
      // string has no storage to read.
      const saved = route.source
        ? null
        : await window.webContents.executeJavaScript('localStorage.getItem("vex-theme")')

      if (route.savedTheme) {
        // A profile that already chose a scheme, opening while the system shows the other one. The
        // load before it is only there to reach the origin's storage: its requests are cancelled
        // by the reload, so what it logged is not this screen's.
        await window.webContents.executeJavaScript(
          `localStorage.setItem("vex-theme", ${JSON.stringify(opposite)})`,
        )
        await load()
        errors.length = 0
      } else if (saved !== null && !route.source) {
        await window.webContents.executeJavaScript('localStorage.removeItem("vex-theme")')
        await load()
      }

      // A saved look, like a saved scheme, would otherwise carry over to every screen after it.
      const look = route.source
        ? null
        : await window.webContents.executeJavaScript('localStorage.getItem("vex-theme-colors")')

      if (route.savedLook) {
        const variant = { preset: route.savedLook, colors: null, custom: {} }
        const colors = JSON.stringify({ light: variant, dark: variant })

        await window.webContents.executeJavaScript(
          `localStorage.setItem("vex-theme-colors", ${JSON.stringify(colors)})`,
        )
        await load()
        errors.length = 0
      } else if (look !== null && !route.source) {
        await window.webContents.executeJavaScript(
          'localStorage.removeItem("vex-theme-colors"); localStorage.removeItem("vex-theme-variables-v4")',
        )
        await load()
      }

      await window.webContents.executeJavaScript(
        `Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 3000))])`,
      )

      if (route.firstFrame) {
        // Paint before photographing: a frame taken before the first paint is a blank sheet, and
        // says nothing about what the screen shows while it waits.
        await window.webContents.executeJavaScript(
          `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
        )
      }

      // A first-frame capture photographs the screen while the data is still on its way.
      await wait(route.firstFrame ? route.firstFrame.at : SETTLE_MS)

      if (route.click) {
        const miss = await clickRoute(window.webContents, route.click)

        if (miss) add(miss)

        await wait(ACT_MS)
      }

      if (route.press) {
        const miss = await pressRoute(window.webContents, route.press)

        if (miss) add(miss)

        await wait(ACT_MS)
      }

      // A screen caught mid entrance is a picture of the transition, not of the screen, and a
      // defect that only exists at the end of it would never be visible. A first frame is the one
      // capture that has to keep the transition, because that is what it is for.
      if (!route.firstFrame) await window.webContents.executeJavaScript(SETTLE_ANIMATIONS)
    } catch (cause) {
      add(cause instanceof Error ? cause.message : String(cause))
    }

    // An offscreen window can answer with the frame it drew before the last load or resize: one
    // appearance behind, or blank. The expected pixels are known, so a frame that kept the old
    // scheme is reloaded once rather than reported as a screen that ignores its theme.
    const shotFrame = async () => {
      const picture = await window.webContents.capturePage()

      await window.webContents.executeJavaScript("void 0")

      return picture
    }

    // The count that matters is the frame's own: the page settles again as soon as it is captured,
    // so a count taken with the reading is a count of a different moment.
    const animating = async () =>
      route.firstFrame
        ? 0
        : await window.webContents.executeJavaScript(`document
            .getAnimations()
            .filter((animation) => {
              const timing = animation.effect && animation.effect.getComputedTiming()
              return animation.playState === "running" && (!timing || Number.isFinite(timing.iterations))
            }).length`)

    const running = await animating()
    let image = await shotFrame()

    if (isBlank(image) || shownScheme(image) !== expected) {
      await wait(200)
      image = await shotFrame()
    }

    window.webContents.invalidate()
    await wait(120)

    const reading = await read(window)

    if (isBlank(image) || shownScheme(image) !== expected) {
      await window.loadURL(window.webContents.getURL())
      await wait(SETTLE_MS)
      image = await shotFrame()
    }

    await wait(100)
    const again = await window.webContents.capturePage()
    const ink = reading ? inkCoverage(image, reading, viewport) : []
    const worstInk = faintest(ink)
    const file = `${route.name}-${viewport}-${appearance}-${side}.png`
    const landed = window.webContents.getURL()
    const failures: string[] = []

    writeFileSync(join(out, file), image.toPNG())

    if (reading === null) failures.push("the page stopped answering the measuring script")

    if (isBlank(image)) failures.push("the capture is one flat colour")

    if (!route.source && !landed.startsWith(`${PAGE_ORIGIN}${route.path}`)) {
      failures.push(`landed on ${landed.replace(PAGE_ORIGIN, "") || "/"}`)
    }

    if (reading && /Something went wrong|Page not found/.test(reading.text)) {
      failures.push("the route rendered its error page")
    }

    if (reading) failures.push(...breaches(route, viewport, reading))

    // A screen that declares its text has arrived shows every box at the ink its colour promises.
    // This is the frame-level proof that an entrance finished, on top of the animation count.
    if (route.expect.ink !== undefined && worstInk && worstInk.coverage < route.expect.ink) {
      failures.push(`"${worstInk.text}" painted ${Math.round(worstInk.coverage * 100)}% of its ink`)
    }

    if (running > 0) failures.push(`${running} animations running when the frame was taken`)

    // The pixels have to show the appearance the screen should be in: the system's, or the
    // profile's saved scheme when the screen is captured with one.
    if (shownScheme(image) !== expected) {
      failures.push(`shows ${shownScheme(image)}, expected ${expected}`)
    }

    for (const absent of route.expect.absent ?? []) {
      if (reading?.text.includes(absent)) {
        failures.push(`the first frame already shows "${absent}"`)
      }
    }

    for (const present of route.expect.present ?? []) {
      if (!reading?.text.includes(present)) {
        failures.push(`by then the screen does not say "${present}"`)
      }
    }

    failures.push(...errors)

    return {
      route: route.path,
      name: route.name,
      viewport,
      appearance,
      file,
      scheme: shownScheme(image),
      system: reading?.system ?? "light",
      column: reading?.column ?? null,
      overflow: reading?.overflow ?? false,
      clipped: reading?.clipped ?? [],
      scroll: reading?.scroll ?? null,
      contrast: reading?.contrast ?? { checked: 0, failures: [], worst: null },
      boxes: reading?.boxes ?? [],
      styles: reading?.styles ?? null,
      animations: running,
      inkWorst: worstInk,
      text: reading?.text ?? "",
      errors,
      failures,
      noise: changedShare(image, again),
    }
  } finally {
    fixture.setLag(0)

    if (!route.source) {
      await window.webContents
        .executeJavaScript('localStorage.removeItem("vex-theme")')
        .catch(() => null)
    }

    window.webContents.off("console-message", fromPage)
    window.webContents.off("did-fail-load", loadFailed)
  }
}

/** One side of a pair: the label, and that revision's built page and preload. */
const Side = z.object({ label: z.string(), pageDir: z.string(), preload: z.string() })

/** Renders every route in both appearances at both viewports for one revision. */
async function runCapture(): Promise<void> {
  const out = z.string().parse(process.env["SHOTS_RUN"])
  const side = Side.parse({
    label: process.env["SHOTS_SIDE"],
    pageDir: process.env["SHOTS_PAGE_DIR"],
    preload: process.env["SHOTS_PRELOAD"],
  })
  const log: RunnerLog = { info: () => undefined, error: (line) => console.error(line) }
  const fixture = await startFixtureApi()

  handlePageProtocol({
    apiOrigin: fixture.origin,
    pageDir: side.pageDir,
    devServer: null,
    devKey: null,
    token: new SessionToken(fixture.origin, fixture.origin),
    client: "shots",
    log,
  })
  answerBridge()
  mkdirSync(out, { recursive: true })

  const sourceDir = z.string().parse(process.env["SHOTS_SOURCE_DIR"])
  const window = shotWindow(fixture.origin, side.preload)
  const shots: Shot[] = []

  for (const appearance of APPEARANCES) {
    for (const viewport of ORDER) {
      for (const route of SHOT_ROUTES) {
        if (route.viewports && !route.viewports.includes(viewport)) continue

        shots.push(
          await capture(
            window,
            route,
            appearance,
            viewport,
            out,
            side.label,
            sourceDir,
            fixture,
          ).catch((cause: unknown): Shot => ({
            route: route.path,
            name: route.name,
            viewport,
            appearance,
            file: "",
            scheme: appearance,
            system: appearance,
            column: null,
            overflow: false,
            clipped: [],
            animations: 0,
            inkWorst: null,
            scroll: null,
            contrast: { checked: 0, failures: [], worst: null },
            boxes: [],
            styles: null,
            text: "",
            errors: [],
            noise: 0,
            failures: [cause instanceof Error ? cause.message : String(cause)],
          })),
        )
      }
    }
  }

  window.destroy()
  await fixture.stop()
  writeFileSync(join(out, `${side.label}.json`), `${JSON.stringify(shots, null, 2)}\n`)
  // Written last, so a side that did not finish its walk leaves no manifest to compose against.
  writeFileSync(
    join(out, `${side.label}.run.json`),
    `${JSON.stringify(
      {
        run: out,
        side: side.label,
        stamp: STAMP,
        screens: shots.map((shot) => shot.name),
        withheld: WITHHELD,
      },
      null,
      2,
    )}\n`,
  )

  // The declared numbers belong to the head. The other side is the before picture, so a screen that
  // misses them there is a difference to read, not a failure of this revision.
  const lean = side.label !== "after"

  for (const shot of shots) {
    const state =
      shot.failures.length === 0 ? "ok" : `${lean ? "DIFFERS" : "FAIL"} ${shot.failures.join("; ")}`
    const column = shot.column ? ` column ${shot.column.width}/${shot.column.gutterLeft}` : ""
    const scheme =
      shot.scheme === shot.system ? "" : ` shows ${shot.scheme}, asked for ${shot.system}`

    console.log(`${side.label} ${shot.file} ${state}${column}${scheme}`)
  }

  const failed = shots.filter((shot) => shot.failures.length > 0).length

  console.log(
    `${side.label}: ${shots.length - failed}/${shots.length} screens captured${lean && failed > 0 ? `, ${failed} differ from the head's numbers` : ""}`,
  )

  app.exit(failed === 0 ? 0 : 1)
}

/** The one pair's contact sheet: before and after down, light and dark across. */
function sheetHtml(viewport: Viewport, tiles: readonly { label: string; file: string }[]): string {
  const tile = TILES[viewport]
  const cells = tiles
    .map((entry) => {
      const bytes = readFileSync(entry.file).toString("base64")

      return `<figure><figcaption>${entry.label}</figcaption><img src="data:image/png;base64,${bytes}"></figure>`
    })
    .join("")

  return `<!doctype html><meta charset="utf-8"><style>
    :root { color-scheme: dark; }
    body { margin: 0; padding: 20px; background: #0a0a0a; color: #ededed; font: 13px/1.4 -apple-system, system-ui, sans-serif; }
    main { display: grid; grid-template-columns: ${tile.width}px ${tile.width}px; gap: 20px; }
    figure { margin: 0; }
    figcaption { padding-bottom: 6px; color: #a3a3a3; }
    img { display: block; width: ${tile.width}px; height: ${tile.height}px; border: 1px solid #2e2e2e; }
  </style><main>${cells}</main>`
}

/** The sheet's size for one viewport: two tiles across, two down. */
function sheetSize(viewport: Viewport): { width: number; height: number } {
  const tile = TILES[viewport]

  return { width: tile.width * 2 + 60, height: tile.height * 2 + 132 }
}

/** Pairs one screen's four captures, when the sheet has a full set. */
async function writeSheet(
  window: BrowserWindow,
  out: string,
  viewport: Viewport,
  name: string,
  tiles: readonly { label: string; file: string }[],
): Promise<string | null> {
  if (tiles.length !== 4 || tiles.some((tile) => !existsSync(tile.file))) return null

  const file = join(out, `sheet-${name}-${viewport}.png`)
  const size = sheetSize(viewport)

  window.setContentSize(size.width, size.height)

  await window.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(sheetHtml(viewport, tiles))}`,
  )
  await wait(SETTLE_MS)

  writeFileSync(file, (await window.webContents.capturePage()).toPNG())

  return file
}

/** The controls whose box moved between the two revisions, as numbers a review can read. */
function moved(
  was: readonly { key: string; x: number; y: number; width: number; height: number }[],
  is: readonly { key: string; x: number; y: number; width: number; height: number }[],
): string[] {
  const lines: string[] = []
  const now = new Map(is.map((box) => [box.key, box]))

  for (const box of was) {
    const match = now.get(box.key)

    if (!match) continue

    const dx = match.x - box.x
    const dy = match.y - box.y
    const dw = match.width - box.width

    if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && Math.abs(dw) < 2) continue

    lines.push(
      `${box.key.split("|").slice(0, 2).join(" ")} moved ${dx >= 0 ? "+" : ""}${dx},${dy >= 0 ? "+" : ""}${dy} and ${dw >= 0 ? "+" : ""}${dw} wide`,
    )

    if (lines.length === MOVED_LIMIT) break
  }

  return lines
}

/** What changed between the two revisions for one screen at one viewport. */
function differences(
  out: string,
  name: string,
  viewport: Viewport,
  appearance: (typeof APPEARANCES)[number],
  before: readonly Shot[],
  after: readonly Shot[],
): string[] {
  const lines: string[] = []
  const matches = (side: readonly Shot[]) =>
    side.find(
      (shot) => shot.name === name && shot.appearance === appearance && shot.viewport === viewport,
    )

  const was = matches(before)
  const is = matches(after)

  if (!was || !is) return [`missing from ${was ? "the before" : "the after"} run`]

  const wasImage = nativeImageFromFile(join(out, was.file))
  const isImage = nativeImageFromFile(join(out, is.file))
  const pixels = changedShare(wasImage, isImage)
  // Animated screens never match themselves, so a difference has to clear that floor first.
  const noise = Math.max(was.noise, is.noise)

  if (pixels > noise + 0.002 && pixels > DIFFERENCE_FLOOR) {
    const regions = changedRegions(wasImage, isImage)
    const where = regions
      .slice(0, 3)
      .map((region) => `${region.width}x${region.height} at ${region.x},${region.y}`)
      .join(" and ")

    lines.push(
      `${(pixels * 100).toFixed(1)}% of pixels differ (noise ${(noise * 100).toFixed(1)}%), ${where || "no single region"}`,
    )
  }

  if (was.column && is.column) {
    const width = Math.round(was.column.width)
    const now = Math.round(is.column.width)

    if (width !== now) lines.push(`column ${width} -> ${now}`)

    if (was.column.gutterLeft !== is.column.gutterLeft)
      lines.push(`left gutter ${was.column.gutterLeft} -> ${is.column.gutterLeft}`)
  }

  if (was.overflow !== is.overflow) lines.push(`overflow ${was.overflow} -> ${is.overflow}`)

  if (was.clipped.length !== is.clipped.length) {
    lines.push(`clipped ${was.clipped.length} -> ${is.clipped.length}`)
  }

  if (was.scheme !== is.scheme) lines.push(`looks ${was.scheme} -> ${is.scheme}`)

  const were = was.contrast.failures.length
  const now = is.contrast.failures.length

  if (were !== now) lines.push(`text under AA ${were} -> ${now}`)

  lines.push(...moved(was.boxes, is.boxes))

  return lines
}

/** A saved capture, or a blank one so a missing file reports as fully different. */
function nativeImageFromFile(file: string): NativeImage {
  const image = nativeImage.createFromPath(file)

  return image.isEmpty() ? nativeImage.createEmpty() : image
}

/** Every screen's numbers at both widths, for a report that does not have to open the images. */
function measurements(shots: readonly Shot[]) {
  return shots.map((shot) => ({
    name: shot.name,
    viewport: shot.viewport,
    appearance: shot.appearance,
    column: shot.column,
    overflowing: shot.overflow,
    clipped: shot.clipped.length,
    scroll: shot.scroll,
    contrast: {
      checked: shot.contrast.checked,
      worst: shot.contrast.worst,
      under: shot.contrast.failures.length,
    },
    controls: shot.boxes.length,
    noise: Number(shot.noise.toFixed(4)),
    failures: shot.failures,
  }))
}

/** Compose sheets and the difference list from both sides' captures, and exit 1 if either failed. */
/** One side's captures, read only when they came from this run and this harness. */
const CaptureManifest = z.object({
  run: z.string(),
  side: z.string(),
  stamp: z.string(),
  screens: z.array(z.string()),
  withheld: z.array(z.string()),
})

function readSide(out: string, label: string): { shots: Shot[]; withheld: string[] } {
  const manifestPath = join(out, `${label}.run.json`)

  if (!existsSync(manifestPath)) {
    throw new Error(
      `The ${label} side left no manifest: that capture did not finish, or it is left over from an older harness. Delete ${out} and capture again.`,
    )
  }

  const manifest = CaptureManifest.safeParse(
    JSON.parse(readFileSync(manifestPath, "utf8")) as unknown,
  )

  if (!manifest.success) {
    throw new Error(`The ${label} manifest does not name a run. Delete ${out} and capture again.`)
  }

  if (manifest.data.run !== out) {
    throw new Error(
      `The ${label} side was captured into ${manifest.data.run}, not ${out}. Capture again.`,
    )
  }

  if (manifest.data.stamp !== STAMP) {
    throw new Error(
      `The ${label} side was measured by a different harness (${manifest.data.stamp}, this one is ${STAMP}). Capture again.`,
    )
  }

  const shots = z
    .array(Shot)
    .safeParse(JSON.parse(readFileSync(join(out, `${label}.json`), "utf8")))

  if (!shots.success) {
    const issue = shots.error.issues[0]

    throw new Error(
      `The ${label} side does not match this harness at ${issue?.path.join(".") ?? "the root"}. Capture again.`,
    )
  }

  return { shots: shots.data, withheld: manifest.data.withheld }
}

async function runCompose(): Promise<void> {
  const out = z.string().parse(process.env["SHOTS_RUN"])
  const labels = z.array(z.string()).length(2).parse(process.env["SHOTS_SIDES"]?.split(","))

  const sides = labels.map((label) => readSide(out, label))
  const [beforeSide, afterSide] = sides

  if (!beforeSide || !afterSide) throw new Error("The pair needs both sides")

  const before = beforeSide.shots
  const after = afterSide.shots
  const withheld = new Map<string, string>()

  for (const [index, side] of sides.entries()) {
    for (const name of side.withheld) withheld.set(name, labels[index] ?? "")
  }

  const window = shotWindow(null, null)
  const screens: {
    route: string
    viewport: Viewport
    sheet: string | null
    differences: string[]
  }[] = []
  const problems: string[] = []

  // The screens this pair has: what both sides walked, in the table's order, so a branch that
  // declares a screen gone is reported rather than failed.
  const walked = new Set([...before, ...after].map((shot) => shot.name))
  const routes = SHOT_ROUTES.filter((route) => walked.has(route.name) || withheld.has(route.name))

  for (const route of routes) {
    for (const viewport of ORDER) {
      if (route.viewports && !route.viewports.includes(viewport)) continue

      const tiles: { label: string; file: string }[] = []
      const differencesForScreen: string[] = []

      for (const [index, side] of sides.entries()) {
        const captures = side.shots

        for (const appearance of APPEARANCES) {
          const shot = captures.find(
            (entry) =>
              entry.name === route.name &&
              entry.appearance === appearance &&
              entry.viewport === viewport,
          )

          tiles.push({
            label: `${labels[index]} · ${appearance}`,
            file: shot ? join(out, shot.file) : "",
          })

          if (withheld.get(route.name) === labels[index] && shot) {
            problems.push(
              `${route.name} ${viewport}: declared gone on the ${labels[index]} side but rendered`,
            )
          }

          differencesForScreen.push(
            ...differences(out, route.name, viewport, appearance, before, after).map(
              (line) => `${appearance}: ${line}`,
            ),
          )
        }
      }

      if (withheld.has(route.name) && viewport === "wide") {
        differencesForScreen.push(
          `declared gone on the ${withheld.get(route.name)} side, so this screen is shown from the other side only`,
        )
      }

      screens.push({
        route: route.name,
        viewport,
        sheet: await writeSheet(window, out, viewport, route.name, tiles),
        differences: differencesForScreen,
      })
    }
  }

  window.destroy()

  writeFileSync(
    join(out, "report.json"),
    `${JSON.stringify({ sides: labels, screens }, null, 2)}\n`,
  )
  writeFileSync(
    join(out, "measurements.json"),
    `${JSON.stringify({ before: measurements(before), after: measurements(after) }, null, 2)}\n`,
  )

  for (const screen of screens) {
    console.log(
      `${screen.route} ${screen.viewport}: ${screen.differences.join("; ") || "no difference"}`,
    )
  }

  const head = after.filter((shot) => shot.failures.length > 0).length
  const changed = before.filter((shot) => shot.failures.length > 0).length

  for (const problem of problems) console.log(problem)

  // The declared numbers describe the head: the revision this run is asking about. The other side
  // is the picture of what changed, so a screen that misses them there is reported, not fatal.
  if (changed > 0)
    console.log(`before: ${changed} screens miss the head's numbers, shown as differences`)

  console.log(`${head === 0 ? "no" : head} failed captures; sheets and report in ${out}`)

  app.exit(head === 0 && problems.length === 0 ? 0 : 1)
}

/**
 * Fails in the terminal and nowhere else. Electron answers an uncaught exception with a blocking
 * error dialog, and this process is never allowed to put anything on the screen: every exit path,
 * including this one, prints the reason and leaves with a non-zero code.
 */
function fail(cause: unknown): void {
  console.error(cause instanceof Error ? (cause.stack ?? cause.message) : String(cause))
  app.exit(1)
}

// Installed before anything else runs, and before the app is ready: with a listener present,
// Electron no longer turns a throw into a modal it has to be dismissed by hand.
process.on("uncaughtException", fail)
process.on("unhandledRejection", fail)
process.on("warning", (warning) => console.error(warning.message))

registerPageScheme()

// A harness leaves nothing on screen: not a window, not a Dock icon, not a menu bar.
if (process.platform === "darwin") app.setActivationPolicy("accessory")

app.setPath("userData", mkdtempSync(join(tmpdir(), "vex-shots-")))

process.on("exit", () => rmSync(app.getPath("userData"), { recursive: true, force: true }))

// A window, a renderer or a helper that dies is a failed pass, reported and closed: no reload,
// no retry, and nothing that could block on a dialog.
app.on("render-process-gone", (_event, _contents, details) => {
  fail(new Error(`A renderer process is gone: ${details.reason}`))
})

app.on("child-process-gone", (_event, details) => {
  fail(new Error(`A ${details.type} process is gone: ${details.reason}`))
})

app.on("web-contents-created", (_event, contents) => {
  contents.on("preload-error", (_preload, path, error) => {
    fail(new Error(`The preload ${path} failed: ${error.message}`))
  })
})

app.once("ready", () => {
  const run = process.env["SHOTS_MODE"] === "compose" ? runCompose : runCapture

  void run().catch(fail)
})
