/**
 * The screenshot harness's Electron process, in two modes that `scripts/shots.ts` calls one after
 * the other.
 *
 * `capture` serves one revision's built page through the app's own `app://vex` handler, walks
 * `SHOT_ROUTES` in both appearances in a hidden offscreen window with that revision's preload,
 * and writes a PNG and a measurement per screen. `compose` pairs the two revisions' captures into
 * one contact sheet per screen and a difference list between them.
 *
 * Both modes report rather than throw: a screen that fails to load, logs a console error or comes
 * back blank fails the run, and the process exits 1 so a caller can gate on it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { DESKTOP_API_ARG } from "@vex/core/protocol/desktop"
import type { RunnerLog } from "@vex/runner/log"
import {
  app,
  BrowserWindow,
  ipcMain,
  type NativeImage,
  nativeImage,
  nativeTheme,
  session,
} from "electron"
import { z } from "zod"

import { SessionToken } from "../main/credentials/session-token"
import { handlePageProtocol, registerPageScheme } from "../main/window/app-protocol"
import { PAGE_ORIGIN } from "../main/window/urls"
import { startFixtureApi } from "./fixture-api"
import { SHOT_ROUTES, type ShotRoute } from "./routes"
import { Reading, Shot } from "./shot"

/** The two appearances every route is captured in, as `nativeTheme.themeSource` values. */
const APPEARANCES = ["light", "dark"] as const

/** The viewport every screen is captured at: a desktop window, before it is widened. */
const VIEWPORT = { width: 1280, height: 900 }

/** How long a route gets to paint its content after its first frame. */
const SETTLE_MS = 600

/** How long the injected measuring script may run before the route counts as stalled. */
const MEASURE_MS = 5_000

/** Distinct colours a page needs before it is a screen rather than an empty sheet. */
const MIN_COLOURS = 8

/** How far one channel has to move before two captures count that pixel as different. */
const PIXEL_TOLERANCE = 8

/** One sheet's tile: a quarter of the two-by-two pair, at half the capture's size. */
const TILE = { width: 620, height: 436 }

/** Keeps the app's own page, sandbox and preload; only the appearance and size are the harness's. */
function shotWindow(apiOrigin: string | null, preload: string | null): BrowserWindow {
  const window = new BrowserWindow({
    ...VIEWPORT,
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
      ...(apiOrigin ? { additionalArguments: [`${DESKTOP_API_ARG}${apiOrigin}`] } : {}),
    },
  })

  // A capture must never put anything else on screen: no popups, no navigation away, no webviews.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  window.webContents.on("will-navigate", (event) => event.preventDefault())
  window.webContents.on("will-attach-webview", (event) => event.preventDefault())

  return window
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

/** The reading script: the document's overflow, clipped boxes, content column and scheme. */
const MEASURE = `(() => {
  const root = document.documentElement
  const column = [...document.querySelectorAll("main *")].find((element) => {
    const style = getComputedStyle(element)
    const width = element.getBoundingClientRect().width
    return style.maxWidth !== "none" && width > 200 && width < root.clientWidth - 40
  })
  const rect = column ? column.getBoundingClientRect() : null
  const cap = column ? parseFloat(getComputedStyle(column).maxWidth) : null
  const clipped = []
  for (const element of document.querySelectorAll("body *")) {
    if (element.clientWidth < 8 || element.clientHeight < 8) continue
    const style = getComputedStyle(element)
    if (style.overflowX !== "hidden" && style.overflowX !== "clip") continue
    if (style.textOverflow === "ellipsis" || style.getPropertyValue("-webkit-line-clamp") !== "none") continue
    if (element.scrollWidth <= element.clientWidth + 1) continue
    const name = element.tagName.toLowerCase() + (element.classList.length ? "." + [...element.classList].slice(0, 2).join(".") : "")
    clipped.push(name + ": " + element.innerText.replace(/\\s+/g, " ").trim().slice(0, 60))
    if (clipped.length === 5) break
  }
  return {
    system: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    error: !!document.querySelector("[data-error-page]"),
    column: rect
      ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, maxWidth: Number.isNaN(cap) ? null : cap }
      : null,
    overflow: root.scrollWidth > root.clientWidth + 1,
    clipped,
    text: document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 200),
  }
})()`

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Runs the measuring script, or null when the page never answered it. */
async function read(window: BrowserWindow): Promise<Reading | null> {
  const script = window.webContents.executeJavaScript(MEASURE).catch(() => null)
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), MEASURE_MS)
  })
  const measured = await Promise.race([script, timeout])

  clearTimeout(timer)

  if (measured === null) return null

  const parsed = Reading.safeParse(measured)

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
    brightness += ((bitmap[index] ?? 0) + (bitmap[index + 1] ?? 0) + (bitmap[index + 2] ?? 0)) / 3
  }

  return brightness / (bitmap.length / 4) < 128 ? "dark" : "light"
}

/** The share of pixels that differ between two captures of the same screen, 0 to 1. */
function changedShare(before: NativeImage, after: NativeImage): number {
  if (before.isEmpty() || after.isEmpty()) return 1

  const ours = before.toBitmap()
  const theirs = after.toBitmap()

  if (ours.length !== theirs.length) return 1

  let changed = 0

  for (let index = 0; index < ours.length; index += 4) {
    if (
      Math.abs((ours[index] ?? 0) - (theirs[index] ?? 0)) > PIXEL_TOLERANCE ||
      Math.abs((ours[index + 1] ?? 0) - (theirs[index + 1] ?? 0)) > PIXEL_TOLERANCE ||
      Math.abs((ours[index + 2] ?? 0) - (theirs[index + 2] ?? 0)) > PIXEL_TOLERANCE
    ) {
      changed += 1
    }
  }

  return changed / (ours.length / 4)
}

/**
 * Captures one route in one appearance, writing its PNG to `out`, or holding the image when `out`
 * is null (the second pass, which measures how much the same revision varies on its own).
 */
async function capture(
  window: BrowserWindow,
  route: ShotRoute,
  appearance: (typeof APPEARANCES)[number],
  out: string | null,
  side: string,
): Promise<{ shot: Shot; image: NativeImage }> {
  const errors: string[] = []
  const add = (line: string) => {
    const text = line.slice(0, 300)

    if (!errors.includes(text)) errors.push(text)
  }

  const fromPage = (event: Electron.WebContentsConsoleMessageEventParams) => {
    if (event.level === "error") add(event.message)
  }

  const loadFailed = (_event: Electron.Event, code: number, description: string, url: string) => {
    if (code !== -3) add(`${url}: ${description} (${code})`)
  }

  window.webContents.on("console-message", fromPage)
  window.webContents.on("did-fail-load", loadFailed)
  nativeTheme.themeSource = appearance
  window.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#101010" : "#ffffff")

  try {
    try {
      await window.loadURL(`${PAGE_ORIGIN}${route.path}`)
      await window.webContents.executeJavaScript(
        `Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 3000))])`,
      )
      await wait(SETTLE_MS)
    } catch (cause) {
      add(cause instanceof Error ? cause.message : String(cause))
    }

    const reading = await read(window)
    const image = await window.webContents.capturePage()
    const file = `${route.name}-${appearance}-${side}.png`
    const landed = window.webContents.getURL()
    const failures: string[] = []

    if (out !== null) writeFileSync(join(out, file), image.toPNG())

    if (reading === null) failures.push("the page stopped answering the measuring script")

    if (isBlank(image)) failures.push("the capture is one flat colour")

    const pathname = URL.canParse(landed) ? new URL(landed).pathname : ""

    if (pathname !== route.path) failures.push(`landed on ${pathname || "/"}`)

    if (reading?.error) failures.push("the route rendered its error page")

    failures.push(...errors)

    return {
      shot: {
        route: route.path,
        name: route.name,
        appearance,
        file,
        scheme: shownScheme(image),
        system: reading?.system ?? "light",
        column: reading?.column ?? null,
        overflow: reading?.overflow ?? false,
        clipped: reading?.clipped ?? [],
        errors,
        failures,
        noise: 0,
      },
      image,
    }
  } finally {
    window.webContents.off("console-message", fromPage)
    window.webContents.off("did-fail-load", loadFailed)
  }
}

/** One side of a pair: the label, and that revision's built page and preload. */
const Side = z.object({ label: z.string(), pageDir: z.string(), preload: z.string() })

/** Renders every route in both appearances for one revision and writes `<label>.json`. */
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
    token: new SessionToken(),
    client: "shots",
    log,
  })
  answerBridge()
  // The page is not allowed to ask this machine for anything (no microphone, no notifications).
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  )
  mkdirSync(out, { recursive: true })

  const window = shotWindow(fixture.origin, side.preload)
  const captured: { route: ShotRoute; shot: Shot }[] = []

  for (const appearance of APPEARANCES) {
    for (const route of SHOT_ROUTES) {
      captured.push({
        route,
        shot: (await capture(window, route, appearance, out, side.label)).shot,
      })
    }
  }

  // The same screens again, twice and unwritten: an animated screen never matches itself, so
  // the larger of the two is the floor a before and after difference has to beat to mean anything.
  for (const { route, shot } of captured) {
    const first = await capture(window, route, shot.appearance, null, side.label)
    const second = await capture(window, route, shot.appearance, null, side.label)
    const image = nativeImageFromFile(join(out, shot.file))

    shot.noise = Math.max(changedShare(image, first.image), changedShare(image, second.image))
  }

  const shots = captured.map((entry) => entry.shot)

  window.destroy()
  await fixture.stop()
  writeFileSync(join(out, `${side.label}.json`), `${JSON.stringify(shots, null, 2)}\n`)

  for (const shot of shots) {
    const state = shot.failures.length === 0 ? "ok" : `FAIL ${shot.failures.join("; ")}`
    const scheme =
      shot.scheme === shot.system ? "" : ` shows ${shot.scheme}, asked for ${shot.system}`
    const column = shot.column ? ` column ${Math.round(shot.column.width)}` : ""

    console.log(`${side.label} ${shot.file} ${state}${column}${scheme}`)
  }

  const failed = shots.filter((shot) => shot.failures.length > 0).length

  console.log(`${side.label}: ${shots.length - failed}/${shots.length} screens captured`)

  finish(failed === 0 ? 0 : 1)
}

/** The one pair's contact sheet: before and after down, light and dark across. */
function sheetHtml(tiles: readonly { label: string; file: string }[]): string {
  const cells = tiles
    .map((tile) => {
      const bytes = readFileSync(tile.file).toString("base64")

      return `<figure><figcaption>${tile.label}</figcaption><img src="data:image/png;base64,${bytes}"></figure>`
    })
    .join("")

  return `<!doctype html><meta charset="utf-8"><style>
    :root { color-scheme: dark; }
    body { margin: 0; padding: 20px; background: #0a0a0a; color: #ededed; font: 13px/1.4 -apple-system, system-ui, sans-serif; }
    main { display: grid; grid-template-columns: ${TILE.width}px ${TILE.width}px; gap: 20px 20px; }
    figure { margin: 0; }
    figcaption { padding-bottom: 6px; color: #a3a3a3; }
    img { display: block; width: ${TILE.width}px; height: ${TILE.height}px; border: 1px solid #2e2e2e; }
  </style><main>${cells}</main>`
}

/** Pairs one screen's four captures, when the sheet has a full set. */
async function writeSheet(
  window: BrowserWindow,
  out: string,
  name: string,
  tiles: readonly { label: string; file: string }[],
): Promise<string | null> {
  if (tiles.length !== 4 || tiles.some((tile) => !existsSync(tile.file))) return null

  const file = join(out, `sheet-${name}.png`)
  const page = join(out, `sheet-${name}.html`)

  writeFileSync(page, sheetHtml(tiles))

  try {
    await window.loadURL(pathToFileURL(page).toString())
    await wait(SETTLE_MS)
    writeFileSync(file, (await window.webContents.capturePage()).toPNG())
  } finally {
    rmSync(page, { force: true })
  }

  return file
}

/** What changed between the two revisions for one screen, as lines a review can read. */
function differences(
  out: string,
  name: string,
  before: readonly Shot[],
  after: readonly Shot[],
): string[] {
  const lines: string[] = []

  for (const appearance of APPEARANCES) {
    const was = before.find((shot) => shot.name === name && shot.appearance === appearance)
    const is = after.find((shot) => shot.name === name && shot.appearance === appearance)

    if (!was || !is) {
      lines.push(`${appearance}: missing from ${was ? "the before" : "the after"} run`)

      continue
    }

    const pixels = changedShare(
      nativeImageFromFile(join(out, was.file)),
      nativeImageFromFile(join(out, is.file)),
    )
    // Animated screens never match themselves, so a difference has to clear that floor first.
    const noise = Math.max(was.noise, is.noise)

    if (pixels > noise * 1.25 + 0.002) {
      lines.push(
        `${appearance}: ${(pixels * 100).toFixed(1)}% of pixels differ (noise ${(noise * 100).toFixed(1)}%)`,
      )
    }

    if (was.column && is.column && Math.round(was.column.width) !== Math.round(is.column.width)) {
      lines.push(
        `${appearance}: column ${Math.round(was.column.width)} -> ${Math.round(is.column.width)}`,
      )
    }

    if (was.overflow !== is.overflow)
      lines.push(`${appearance}: overflow ${was.overflow} -> ${is.overflow}`)

    if (was.clipped.length !== is.clipped.length) {
      lines.push(`${appearance}: clipped ${was.clipped.length} -> ${is.clipped.length}`)
    }

    if (was.scheme !== is.scheme) lines.push(`${appearance}: looks ${was.scheme} -> ${is.scheme}`)
  }

  return lines
}

/** A saved capture, or a blank one so a missing file reports as fully different. */
function nativeImageFromFile(file: string): NativeImage {
  const image = nativeImage.createFromPath(file)

  return image.isEmpty() ? nativeImage.createEmpty() : image
}

/** Compose sheets and the difference list from both sides' captures, and exit 1 if either failed. */
async function runCompose(): Promise<void> {
  const out = z.string().parse(process.env["SHOTS_RUN"])
  const labels = z.array(z.string()).length(2).parse(process.env["SHOTS_SIDES"]?.split(","))

  const sides = labels.map((label) =>
    z.array(Shot).parse(JSON.parse(readFileSync(join(out, `${label}.json`), "utf8"))),
  )
  const [before, after] = sides

  if (!before || !after) throw new Error("The pair needs both sides")

  const window = shotWindow(null, null)

  window.setContentSize(TILE.width * 2 + 60, TILE.height * 2 + 120)

  const screens: { route: string; sheet: string | null; differences: string[] }[] = []

  for (const route of SHOT_ROUTES) {
    const tiles: { label: string; file: string }[] = []

    for (const [index, side] of sides.entries()) {
      for (const appearance of APPEARANCES) {
        const shot = side.find(
          (entry) => entry.name === route.name && entry.appearance === appearance,
        )

        tiles.push({
          label: `${labels[index]} · ${appearance}`,
          file: shot ? join(out, shot.file) : "",
        })
      }
    }

    let sheet: string | null = null

    try {
      sheet = await writeSheet(window, out, route.name, tiles)
    } catch (cause) {
      console.error(`${route.name}: the contact sheet failed: ${String(cause)}`)
    }

    screens.push({
      route: route.name,
      sheet,
      differences: differences(out, route.name, before, after),
    })
  }

  window.destroy()

  writeFileSync(
    join(out, "report.json"),
    `${JSON.stringify({ sides: labels, screens }, null, 2)}\n`,
  )

  for (const screen of screens) {
    console.log(`${screen.route}: ${screen.differences.join("; ") || "no difference"}`)
  }

  const failed =
    [...before, ...after].filter((shot) => shot.failures.length > 0).length +
    screens.filter((screen) => screen.sheet === null).length

  console.log(`${failed === 0 ? "no" : failed} failed captures; sheets and report in ${out}`)

  finish(failed === 0 ? 0 : 1)
}

/** Ends the run, removing the temporary profile the window was opened with. */
function finish(code: number): void {
  rmSync(app.getPath("userData"), { recursive: true, force: true })
  app.exit(code)
}

registerPageScheme()

// A harness leaves nothing on screen: not a window, not a Dock icon, not a menu bar.
if (process.platform === "darwin") app.setActivationPolicy("accessory")

app.setPath("userData", mkdtempSync(join(tmpdir(), "vex-shots-")))

process.on("exit", () => rmSync(app.getPath("userData"), { recursive: true, force: true }))

// Nothing this tool does may reach the owner's screen. Without these, Electron answers an
// uncaught error with a modal dialog; the harness reports the error and exits instead.
for (const fault of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(fault, (cause: unknown) => {
    console.error(cause instanceof Error ? (cause.stack ?? cause.message) : String(cause))
    finish(1)
  })
}

app.once("ready", () => {
  const run = process.env["SHOTS_MODE"] === "compose" ? runCompose : runCapture

  void run().catch((cause: unknown) => {
    console.error(cause instanceof Error ? cause.stack : String(cause))
    app.exit(1)
  })
})
