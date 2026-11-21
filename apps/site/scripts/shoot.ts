/**
 * Captures the home page at the two review widths in both appearances, in the
 * states the action puts the mark in, and writes real measurements beside each
 * PNG: layout, contrast, and pixels decoded from the capture itself.
 *
 *   bun scripts/shoot.ts --out ~/.capy/work/site-metal-shots/after
 *
 * Needs a built `dist/` and Google Chrome. No dependency beyond bun: the page
 * is served by Bun.serve and driven over the DevTools protocol, and the PNG
 * analysis decodes Chrome's own output with node:zlib.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { inflateSync } from "node:zlib"

import { hasKey, isNull, isNumber, isObject, isString } from "@vex/core/utils/guards"

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

const args = process.argv.slice(2)
const outArg = args.indexOf("--out")
const out = outArg === -1 ? "/tmp/site-shots" : args[outArg + 1]!
const urlArg = args.indexOf("--url")
const targetUrl = urlArg === -1 ? null : args[urlArg + 1]!
const root = new URL("../dist/", import.meta.url).pathname

mkdirSync(out, { recursive: true })

const page = await Bun.file(join(root, "index.html")).text()
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    const direct = Bun.file(join(root, pathname))

    if (pathname !== "/" && direct.size > 0) return new Response(direct)

    const html = Bun.file(join(root, `${pathname.replace(/^\//, "")}.html`))

    if (pathname !== "/" && html.size > 0) return new Response(html)

    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } })
  },
})

const origin = targetUrl ?? `http://127.0.0.1:${server.port}/`
const profile = join(out, ".chrome")
// A port of Chrome's own choosing, read from the profile once it is up: a fixed one
// collides with every other harness on the machine.
const chrome = Bun.spawn(
  [
    CHROME,
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "about:blank",
  ],
  { stdout: "ignore", stderr: "pipe" },
)

function closeCapture() {
  chrome.kill()
  void server.stop(true)
}

process.once("exit", closeCapture)

async function target(): Promise<string> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const file = Bun.file(join(profile, "DevToolsActivePort"))

    if (await file.exists()) {
      const port = Number((await file.text()).split("\n")[0])

      if (port > 0) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
            method: "PUT",
          })

          if (res.ok)
            return (await res.json().then((body: { webSocketDebuggerUrl: string }) => body))
              .webSocketDebuggerUrl
        } catch {
          // chrome is up but its socket is not listening yet
        }
      }
    }

    await Bun.sleep(100)
  }

  throw new Error("chrome did not answer")
}

const socket = new WebSocket(await target())

await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve)
  socket.addEventListener("error", reject)
})

let id = 0

interface DevToolsReply {
  id?: number
  result?: unknown
  error?: { message: string }
}

const pending = new Map<number, (reply: DevToolsReply) => void>()

/** Reads one DevTools frame; events and malformed frames carry no reply id and are ignored. */
function devToolsReply(data: string): (DevToolsReply & { id: number }) | null {
  const message: unknown = JSON.parse(data)

  if (!isObject(message) || !isNumber(message.id)) return null

  const reply: DevToolsReply & { id: number } = { id: message.id, result: message.result }
  const error = isObject(message.error) ? message.error.message : undefined

  if (isString(error)) reply.error = { message: error }

  return reply
}

socket.addEventListener("message", (event) => {
  const reply = devToolsReply(String(event.data))

  if (!reply) return

  const settle = pending.get(reply.id)

  if (settle) {
    pending.delete(reply.id)
    settle(reply)
  }
})

function send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const requestId = ++id

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId)
      reject(new Error(`devtools did not answer ${method}`))
    }, 30_000)

    pending.set(requestId, ({ error, result }) => {
      clearTimeout(timer)

      if (error) {
        reject(new Error(`${method} failed: ${error.message}`))

        return
      }

      resolve(result)
    })
    socket.send(JSON.stringify({ id: requestId, method, params }))
  })
}

await send("Page.enable")
await send("Runtime.enable")
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.__cls = 0; new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__cls += entry.value
  }).observe({ type: "layout-shift", buffered: true });
  window.__raf = 0;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => { window.__raf += 1; return raf(callback) }`,
})

/** One string field of a DevTools result, or an error naming the command that lacked it. */
function stringField(result: unknown, key: string, method: string): string {
  const value = hasKey(result, key) ? result[key] : undefined

  if (!isString(value)) throw new Error(`${method} answered without ${key}`)

  return value
}

/** A base64 PNG of the page, or of `clip` when given. */
async function screenshot(clip?: Record<string, number>) {
  const method = "Page.captureScreenshot"
  const params: Record<string, unknown> = { format: "png", captureBeyondViewport: false }

  if (clip) params.clip = clip

  return stringField(await send(method, params), "data", method)
}

async function evaluate(expression: string) {
  const reply = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })

  if (hasKey(reply, "exceptionDetails") && reply.exceptionDetails)
    throw new Error(`page probe failed: ${JSON.stringify(reply.exceptionDetails)}`)

  const result = hasKey(reply, "result") ? reply.result : undefined

  return hasKey(result, "value") ? result.value : undefined
}

/** A page value the probe must have returned as a number. */
async function evaluateNumber(expression: string) {
  const value = await evaluate(expression)

  if (!isNumber(value)) throw new Error(`${expression} is not a number`)

  return value
}

const PROBE = `(() => {
  const box = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) }
  }
  const parse = (color) => {
    const m = color.match(/rgba?\\(([^)]+)\\)/)
    if (!m) return null
    const parts = m[1].split(/[,\\s/]+/).filter(Boolean).map(Number)
    return [parts[0], parts[1], parts[2], parts[3] === undefined ? 1 : parts[3]]
  }
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const mix = (over, under) => {
    const a = over[3]
    return [0, 1, 2].map((i) => over[i] * a + under[i] * (1 - a)).concat(1)
  }
  const backdrop = (el) => {
    let layers = []
    for (let node = el; node; node = node.parentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor)
      if (!bg) continue
      if (bg[3] > 0) layers.push(bg)
      if (bg[3] === 1) break
    }
    let base = parse(getComputedStyle(document.body).backgroundColor) ?? [0, 0, 0, 1]
    for (const layer of layers.reverse()) base = mix(layer, base)
    return base
  }
  const ratio = (el) => {
    if (!el) return null
    const ink = parse(getComputedStyle(el).color)
    if (!ink) return null
    const bg = backdrop(el)
    const text = ink[3] < 1 ? mix(ink, bg) : ink
    const [a, b] = [lum(text), lum(bg)].sort((x, y) => y - x)
    return +((a + 0.05) / (b + 0.05)).toFixed(2)
  }
  const edge = (el) => {
    if (!el) return null
    const style = getComputedStyle(el)
    const ink = parse(style.borderTopColor)
    if (!ink || !(parseFloat(style.borderTopWidth) > 0)) return null
    const bg = backdrop(el.parentElement ?? el)
    const [a, b] = [lum(mix(ink, bg)), lum(bg)].sort((x, y) => y - x)
    return +((a + 0.05) / (b + 0.05)).toFixed(2)
  }
  const q = (selectors) => selectors.split(", ").map((s) => document.querySelector(s)).find(Boolean) ?? null
  const visible = (el) => el && getComputedStyle(el).visibility !== "hidden" ? el : null
  const bands = []
  let previous = null
  const rows = [
    ["header", ".header"],
    ["mark", ".mark, .hero-mark"],
    ["title", "h1"],
    ["lede", ".lede, .description"],
    ["aside", ".aside, .offer, .plans"],
    ["access", ".access"],
    ["fine", ".fine, .privacy-note"],
  ]
  for (const [selector, candidates] of rows) {
    const el = q(candidates)
    const rect = box(el)
    if (!rect) continue
    bands.push({
      selector,
      ...rect,
      gapAbove: previous === null ? null : +(rect.top - previous).toFixed(1),
      text: el.innerText ? el.innerText.replace(/\\s+/g, " ").trim().slice(0, 80) : null,
      fontSize: getComputedStyle(el).fontSize,
      contrast: selector === "title" || selector === "lede" || selector === "aside" || selector === "fine" ? ratio(el) : null,
    })
    previous = rect.bottom
  }
  const overflowers = []
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    if (r.right > innerWidth + 0.5 || r.left < -0.5 || el.scrollWidth > el.clientWidth + 1) {
      overflowers.push({ tag: el.tagName.toLowerCase(), cls: el.className || null, ...box(el) })
    }
  }
  const clipped = []
  for (const el of document.querySelectorAll(".field, #email, .button, .status, .fine, .signin, h1, .lede, .aside, [data-mark]")) {
    const r = el.getBoundingClientRect()
    if (r.right > innerWidth + 0.5 || r.left < -0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) {
      clipped.push({ tag: el.tagName.toLowerCase(), cls: el.className || el.id || null, ...box(el) })
    }
  }
  const overlaps = []
  const textNodes = [".title", ".lede", ".aside", ".fine", ".signin", ".status"]
    .map((s) => [s, document.querySelector(s)])
    .filter(([, el]) => el && el.getBoundingClientRect().height > 0)
  for (let i = 0; i < textNodes.length; i += 1) {
    for (let j = i + 1; j < textNodes.length; j += 1) {
      const a = textNodes[i][1].getBoundingClientRect()
      const b = textNodes[j][1].getBoundingClientRect()
      const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (overlap > 0.5 && vertical > 0.5) overlaps.push([textNodes[i][0], textNodes[j][0]])
    }
  }
  const field = visible(q(".field, #email"))
  const input = visible(q("#email"))
  const button = visible(q(".button, .buy-button"))
  const controls = [field, button].filter(Boolean)
  if (controls.length === 2) {
    const a = controls[0].getBoundingClientRect()
    const b = controls[1].getBoundingClientRect()
    const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left)
    const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    if (overlap > 0.5 && vertical > 0.5) overlaps.push(["field", "button"])
  }
  const markHost = document.querySelector("[data-mark]")
  const metal = markHost && markHost.querySelector("canvas:not(.mark-orb-canvas)")
  const orb = markHost && markHost.querySelector(".mark-orb-canvas")
  const form = document.querySelector("[data-waitlist]")
  return {
    viewport: { width: innerWidth, height: innerHeight },
    document: {
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
    },
    overflow: +(document.documentElement.scrollWidth - innerWidth).toFixed(1),
    contentBelowFold: +(document.documentElement.scrollHeight - innerHeight).toFixed(1),
    fontLoaded: document.fonts.check('16px Apfel'),
    state: form ? form.dataset.state ?? "rest" : null,
    status: document.querySelector(".status")?.innerText ?? null,
    focused: document.activeElement?.id || document.activeElement?.tagName || null,
    webgl2: Boolean(document.createElement("canvas").getContext("webgl2")),
    markLive: markHost?.classList.contains("is-live") ?? false,
    faceOpacity: (() => {
      const face = markHost?.querySelector(".mark-face")
      return face ? getComputedStyle(face).opacity : null
    })(),
    focusRing: (() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const style = getComputedStyle(el)
      const width = parseFloat(style.outlineWidth)
      if (!(width > 0) || style.outlineStyle === "none") return null
      const ink = parse(style.outlineColor)
      if (!ink) return null
      const page = parse(getComputedStyle(document.body).backgroundColor)
      if (!page) return null
      const [a, b] = [lum(ink), lum(page)].sort((x, y) => y - x)
      return { width, offset: parseFloat(style.outlineOffset), vsPage: +((a + 0.05) / (b + 0.05)).toFixed(2) }
    })(),
    mark: box(markHost),
    metal: metal ? { ...box(metal), opacity: getComputedStyle(metal).opacity, width: metal.width, height: metal.height } : null,
    orb: orb ? { ...box(orb), visibility: getComputedStyle(orb).visibility, width: orb.width, height: orb.height } : null,
    bands,
    overlaps,
    overflowers,
    clipped,
    primary: {
      field: box(field),
      input: box(input),
      button: box(button),
      buttonContrast: (() => {
        const el = button
        if (!el) return null
        const swatch = document.createElement("i")
        swatch.style.backgroundColor = "var(--accent)"
        document.body.append(swatch)
        const fill = parse(getComputedStyle(swatch).backgroundColor)
        swatch.remove()
        const ink = parse(getComputedStyle(el).color)
        if (!ink || !fill) return null
        const [a, b] = [lum(ink), lum(fill)].sort((x, y) => y - x)
        return +((a + 0.05) / (b + 0.05)).toFixed(2)
      })(),
      fieldEdge: edge(input),
      inputContrast: ratio(input),
      placeholderContrast: (() => {
        const el = input
        if (!el) return null
        const probe = document.createElement("span")
        probe.textContent = "x"
        probe.style.color = "var(--ink-2)"
        document.body.append(probe)
        const v = ratio(probe)
        probe.remove()
        return v
      })(),
    },
    contrasts: {
      title: ratio(q("h1")),
      lede: ratio(q(".lede, .description")),
      aside: ratio(q(".aside, .plans")),
      fine: ratio(q(".fine, .privacy-note")),
      signin: ratio(q(".signin, .header-note")),
      status: ratio(q(".status")),
    },
    contentHeight: +(document.querySelector(".hero")?.getBoundingClientRect().height.toFixed(1) ?? 0),
    cls: +(window.__cls ?? -1).toFixed(4),
  }
})()`

interface Bitmap {
  width: number
  height: number
  data: Uint8Array
}

function decodePng(buffer: Uint8Array): Bitmap {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let colorType = 0
  const parts: Uint8Array[] = []

  while (pos < buffer.length) {
    const length = view.getUint32(pos)
    const type = String.fromCharCode(...buffer.subarray(pos + 4, pos + 8))
    const data = buffer.subarray(pos + 8, pos + 8 + length)

    if (type === "IHDR") {
      width = view.getUint32(pos + 8)
      height = view.getUint32(pos + 12)
      depth = data[8]!
      colorType = data[9]!
    } else if (type === "IDAT") parts.push(data)
    else if (type === "IEND") break

    pos += 12 + length
  }

  if (depth !== 8) throw new Error(`png depth ${depth}`)

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
  const joined = new Uint8Array(total)
  let offset = 0

  for (const part of parts) {
    joined.set(part, offset)
    offset += part.byteLength
  }

  const raw = inflateSync(joined)
  const stride = width * channels
  const rgba = new Uint8Array(width * height * 4)
  let previous = new Uint8Array(stride)

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const current = new Uint8Array(stride)

    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? current[x - channels]! : 0
      const b = previous[x]!
      const c = x >= channels ? previous[x - channels]! : 0
      let value = line[x]!

      if (filter === 1) value += a
      else if (filter === 2) value += b
      else if (filter === 3) value += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)

        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }

      current[x] = value & 255
    }

    for (let x = 0; x < width; x += 1) {
      const s = x * channels
      const d = (y * width + x) * 4

      rgba[d] = current[s]!
      rgba[d + 1] = channels > 1 ? current[s + 1]! : current[s]!
      rgba[d + 2] = channels > 2 ? current[s + 2]! : current[s]!
      rgba[d + 3] = channels === 4 ? current[s + 3]! : 255
    }

    previous = current
  }

  return { width, height, data: rgba }
}

const linear = (value: number) => {
  const c = value / 255

  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminanceAt(bitmap: Bitmap, x: number, y: number) {
  const index = (Math.round(y) * bitmap.width + Math.round(x)) * 4

  return (
    0.2126 * linear(bitmap.data[index]!) +
    0.7152 * linear(bitmap.data[index + 1]!) +
    0.0722 * linear(bitmap.data[index + 2]!)
  )
}

function contrastOf(a: number, b: number) {
  const [high, low] = a > b ? [a, b] : [b, a]

  return +((high + 0.05) / (low + 0.05)).toFixed(2)
}

function percentile(values: number[], at: number) {
  if (!values.length) return 0

  const sorted = values.toSorted((a, b) => a - b)

  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * at))]!
}

interface Box {
  top: number
  left: number
  width: number
  height: number
}

/** Page background near the mark, sampled well outside its box and its shadow. */
function backdropOf(bitmap: Bitmap, box: Box) {
  const channels: number[][] = [[], [], []]
  const x = box.left + box.width / 2

  for (const offset of [46, 54, 62]) {
    for (const y of [box.top - offset, box.top + box.height + offset]) {
      if (y > 4 && y < bitmap.height - 4) {
        const index = (Math.round(y) * bitmap.width + Math.round(x)) * 4

        for (let c = 0; c < 3; c += 1) channels[c]!.push(bitmap.data[index + c]!)
      }
    }
  }

  for (const c of [0, 1, 2]) {
    if (!channels[c]!.length) throw new Error("no backdrop samples")
  }

  const rgb = channels.map((values) => percentile(values, 0.5))
  const lum = 0.2126 * linear(rgb[0]!) + 0.7152 * linear(rgb[1]!) + 0.0722 * linear(rgb[2]!)

  return { rgb, lum }
}

interface MarkPixels {
  coverage: number
  extent: { left: number; top: number; right: number; bottom: number } | null
  dots: number
  radius: { p10: number; p50: number; p90: number }
  /** Radius in px holding 95% and 99% of the ink, inside the box-shadow's outer 6%. */
  silhouette: { p95: number; p99: number }
  ink: { p2: number; p50: number; p98: number }
  /** Luminance of the clearly-inked pixels, and their contrast against the page. */
  core: { p10: number; p50: number; p90: number; contrast: number }
  rings: number[]
  edge: { inner: number; outer: number }
}

/** Everything the capture itself says about the mark's pixels. */
function readMark(bitmap: Bitmap, box: Box): MarkPixels {
  const backdrop = backdropOf(bitmap, box)
  const threshold = 0.02
  const left = Math.max(0, Math.floor(box.left))
  const top = Math.max(0, Math.floor(box.top))
  const right = Math.min(bitmap.width - 1, Math.ceil(box.left + box.width))
  const bottom = Math.min(bitmap.height - 1, Math.ceil(box.top + box.height))
  const mask = new Uint8Array((right - left + 1) * (bottom - top + 1))
  const width = right - left + 1
  const inks: number[] = []
  let marked = 0
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const lum = luminanceAt(bitmap, x, y)
      const at = (y * bitmap.width + x) * 4
      const spread = Math.max(
        Math.abs(bitmap.data[at]! - backdrop.rgb[0]!),
        Math.abs(bitmap.data[at + 1]! - backdrop.rgb[1]!),
        Math.abs(bitmap.data[at + 2]! - backdrop.rgb[2]!),
      )
      const ink = Math.abs(lum - backdrop.lum)

      if (ink > threshold || spread > 12) {
        mask[(y - top) * width + (x - left)] = 1
        marked += 1
        inks.push(lum)

        if (x < minX) minX = x

        if (x > maxX) maxX = x

        if (y < minY) minY = y

        if (y > maxY) maxY = y
      }
    }
  }

  const total = width * (bottom - top + 1)
  const seen = new Uint8Array(mask.length)
  const radii: number[] = []
  const silhouette: number[] = []
  const silhouetteLimit = 0.94 * (box.width / 2)
  const rings = [0, 0, 0, 0, 0]
  const ringCount = [0, 0, 0, 0, 0]
  const dotRings: number[][] = [[], [], [], [], []]
  const centerX = box.left + box.width / 2
  const centerY = box.top + box.height / 2

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const index = (y - top) * width + (x - left)
      const reach = Math.hypot(x + 0.5 - centerX, y + 0.5 - centerY) / (box.width / 2)
      const ring = Math.min(4, Math.floor(reach * 5))

      ringCount[ring]! += 1

      if (mask[index] && reach * (box.width / 2) <= silhouetteLimit) {
        silhouette.push(reach * (box.width / 2))
      }

      if (!mask[index]) continue

      rings[ring]! += 1

      if (seen[index]) continue

      const queue = [index]
      const blob: number[] = []

      seen[index] = 1

      while (queue.length) {
        const at = queue.pop()!

        blob.push(at)

        const bx = at % width
        const by = Math.floor(at / width)

        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = bx + dx
          const ny = by + dy

          if (nx < 0 || ny < 0 || nx >= width || ny > bottom - top) continue

          const next = ny * width + nx

          if (!mask[next] || seen[next]) continue

          seen[next] = 1
          queue.push(next)
        }
      }

      const radius = Math.sqrt(blob.length / Math.PI)

      if (blob.length >= 2) {
        radii.push(radius)
        dotRings[ring]!.push(radius)
      }
    }
  }

  const inkValues = [...inks].toSorted((a, b) => a - b)
  const core = inkValues.filter((lum) => Math.abs(lum - backdrop.lum) > 0.18)
  const coreMedian = percentile(core, 0.5)

  return {
    coverage: +((marked / total) * 100).toFixed(1),
    extent: marked ? { left: minX, top: minY, right: maxX, bottom: maxY } : null,
    dots: radii.length,
    radius: {
      p10: +percentile(radii, 0.1).toFixed(2),
      p50: +percentile(radii, 0.5).toFixed(2),
      p90: +percentile(radii, 0.9).toFixed(2),
    },
    silhouette: {
      p95: +percentile(silhouette, 0.95).toFixed(1),
      p99: +percentile(silhouette, 0.99).toFixed(1),
    },
    ink: {
      p2: +percentile(inkValues, 0.02).toFixed(3),
      p50: +percentile(inkValues, 0.5).toFixed(3),
      p98: +percentile(inkValues, 0.98).toFixed(3),
    },
    core: {
      p10: +percentile(core, 0.1).toFixed(3),
      p50: +coreMedian.toFixed(3),
      p90: +percentile(core, 0.9).toFixed(3),
      contrast: contrastOf(coreMedian, backdrop.lum),
    },
    rings: rings.map(
      (count, index) => +((count / Math.max(1, ringCount[index]!)) * 100).toFixed(1),
    ),
    edge: {
      inner: +percentile(dotRings[1] ?? [], 0.5).toFixed(2),
      outer: +percentile(dotRings[3] ?? [], 0.5).toFixed(2),
    },
  }
}

/**
 * Every pixel of the rim's 2 px band along the straight parts of all four edges, in a fixed
 * order, with its contrast against whichever of the two surfaces it separates it differs
 * from most. A band that fails both is invisible; taking the better one is the most
 * generous reading and still fails when the rim sits between two near-identical surfaces.
 * The corners are skipped because the border radius there is page, not metal.
 */
function readRim(bitmap: Bitmap, field: Box) {
  const inset = 12
  const samples: number[] = []
  const left = Math.round(field.left)
  const top = Math.round(field.top)
  const width = Math.round(field.width)
  const height = Math.round(field.height)

  for (let d = 0; d < 2; d += 1) {
    for (let x = left + inset; x <= left + width - 1 - inset; x += 1) {
      samples.push(luminanceAt(bitmap, x, top + d))
    }

    for (let x = left + inset; x <= left + width - 1 - inset; x += 1) {
      samples.push(luminanceAt(bitmap, x, top + height - 1 - d))
    }

    for (let y = top + inset; y <= top + height - 1 - inset; y += 1) {
      samples.push(luminanceAt(bitmap, left + d, y))
    }

    for (let y = top + inset; y <= top + height - 1 - inset; y += 1) {
      samples.push(luminanceAt(bitmap, left + width - 1 - d, y))
    }
  }

  const fill = luminanceAt(bitmap, left + 10, top + height / 2)
  const pageLum = luminanceAt(bitmap, left + 40, top - 12)
  const best = samples.map((value) => Math.max(contrastOf(value, pageLum), contrastOf(value, fill)))

  return {
    page: +pageLum.toFixed(3),
    fill: +fill.toFixed(3),
    lum: {
      p05: +percentile(samples, 0.05).toFixed(3),
      p50: +percentile(samples, 0.5).toFixed(3),
      p95: +percentile(samples, 0.95).toFixed(3),
    },
    contrast: {
      p05: +percentile(best, 0.05).toFixed(2),
      p10: +percentile(best, 0.1).toFixed(2),
      p50: +percentile(best, 0.5).toFixed(2),
    },
    under3: +((best.filter((value) => value < 3).length / best.length) * 100).toFixed(1),
    series: samples.map((value) => +value.toFixed(3)),
  }
}

/** Pixels inside the mark that changed between two frames of the same state. */
function changedPixels(before: Bitmap, after: Bitmap, box: Box) {
  const left = Math.max(0, Math.floor(box.left))
  const top = Math.max(0, Math.floor(box.top))
  const right = Math.min(before.width - 1, Math.ceil(box.left + box.width))
  const bottom = Math.min(before.height - 1, Math.ceil(box.top + box.height))
  let changed = 0
  let total = 0
  let peak = 0

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      total += 1

      const at = (y * before.width + x) * 4
      const spread = Math.max(
        Math.abs(before.data[at]! - after.data[at]!),
        Math.abs(before.data[at + 1]! - after.data[at + 1]!),
        Math.abs(before.data[at + 2]! - after.data[at + 2]!),
      )

      if (spread > 6) changed += 1

      if (spread > peak) peak = spread
    }
  }

  return { changed, percent: +((changed / Math.max(1, total)) * 100).toFixed(1), peak }
}

interface ProbeResult {
  overflow: number
  contentBelowFold: number
  cls: number
  state: string | null
  status: string | null
  focused: string | null
  markLive: boolean
  webgl2: boolean
  faceOpacity: string | null
  focusRing: { width: number; offset: number; vsPage: number } | null
  mark: Box | null
  metal: { opacity: string; width: number; height: number } | null
  orb: { visibility: string; width: number; height: number } | null
  overlaps: string[][]
  overflowers: { tag: string; cls: string | null }[]
  clipped: { tag: string; cls: string | null }[]
  bands: { selector: string; height: number; gapAbove: number | null }[]
  primary: {
    field: Box | null
    input: Box | null
    button: Box | null
    buttonContrast: number | null
    fieldEdge: number | null
    inputContrast: number | null
    placeholderContrast: number | null
  }
  contrasts: Record<string, number | null>
  contentHeight: number
  viewport: { width: number; height: number }
  document: { scrollWidth: number; scrollHeight: number; bodyBackground: string }
}

function isBox(value: unknown): value is Box {
  return (
    isObject(value) &&
    isNumber(value.top) &&
    isNumber(value.left) &&
    isNumber(value.width) &&
    isNumber(value.height)
  )
}

/** Checks the probe fields this script reads; the rest go into the report as the page returned them. */
function isProbeResult(value: unknown): value is ProbeResult {
  return (
    isObject(value) &&
    isNumber(value.overflow) &&
    isNumber(value.contentBelowFold) &&
    isNumber(value.cls) &&
    (isNull(value.state) || isString(value.state)) &&
    (isNull(value.faceOpacity) || isString(value.faceOpacity)) &&
    (isNull(value.mark) || isBox(value.mark)) &&
    isObject(value.primary) &&
    (isNull(value.primary.field) || isBox(value.primary.field)) &&
    (isNull(value.primary.button) || isBox(value.primary.button))
  )
}

type State =
  | "rest"
  | "focus"
  | "morph"
  | "sending"
  | "done"
  | "reduced"
  | "reducedMetal"
  | "reducedSending"
  | "reducedDone"
  | "fallback"
  | "noOrb"

interface Case {
  name: string
  width: number
  height: number
  scheme: "dark" | "light"
  state: State
}

/** States that need the waitlist form; a capture of a page without one is skipped. */
function needsForm(state: State) {
  return state !== "rest" && state !== "reduced" && state !== "fallback" && state !== "noOrb"
}

const cases: Case[] = []

for (const width of [390, 1280]) {
  const height = width === 390 ? 844 : 800

  for (const scheme of ["dark", "light"] as const) {
    for (const state of [
      "rest",
      "focus",
      "morph",
      "sending",
      "done",
      "reduced",
      "reducedMetal",
      "reducedSending",
      "reducedDone",
      "fallback",
      "noOrb",
    ] as const) {
      cases.push({ name: `${width}-${scheme}-${state}`, width, height, scheme, state })
    }
  }
}

/**
 * A fast capture of one control's neighbourhood, with the box moved into the crop. The
 * travelling band crosses a given point in about 160 ms, so a full-page screenshot —
 * roughly 150 ms of encode each — cannot sample the animation; a 400 x 90 crop can.
 */
async function grabRegion(box: Box) {
  const margin = 20
  const x = Math.max(0, Math.floor(box.left - margin))
  const y = Math.max(0, Math.floor(box.top - margin))
  const frame = await screenshot({
    x,
    y,
    width: Math.ceil(box.width + margin * 2),
    height: Math.ceil(box.height + margin * 2),
    scale: 1,
  })

  return {
    bitmap: decodePng(Uint8Array.from(atob(frame), (c) => c.charCodeAt(0))),
    box: { left: box.left - x, top: box.top - y, width: box.width, height: box.height },
  }
}

/** Animation frames the page requested over half a second: a still page asks for none. */
async function framesPerSecond() {
  const before = await evaluateNumber("window.__raf")

  await Bun.sleep(500)

  const after = await evaluateNumber("window.__raf")

  return Math.round((after - before) / 0.5)
}

interface RimTravel {
  /**
   * A fixed point of the rim, over the whole animation: the largest luminance swing any
   * one point makes as the band passes, and how many frames the burst took. One lit
   * region travelling gives a large peak; nothing travelling gives near zero.
   */
  point: { peak: number; frames: number }
  /**
   * At each instant, the brightest rim pixel and the median rim pixel, as the median over
   * the burst. One lit region leaves the brightest pixel near the specular and the median
   * pixel at the body's level; a whole-surface shimmer lifts the median with the maximum.
   */
  instant: { bright: number; median: number }
  /** Share of the rim within 0.05 of its rest value, averaged over the frames and at worst. */
  still: { mean: number; worst: number }
}

function travel(frames: number[][], rest: number[] | null): RimTravel {
  const swings: number[] = []
  const length = frames[0]?.length ?? 0

  for (let i = 0; i < length; i += 1) {
    let high = rest ? rest[i]! : -Infinity
    let low = rest ? rest[i]! : Infinity

    for (const frame of frames) {
      const value = frame[i]!

      if (value > high) high = value

      if (value < low) low = value
    }

    swings.push(high - low)
  }

  const shares = rest
    ? frames.map((series) => {
        let close = 0

        for (let i = 0; i < Math.min(series.length, rest.length); i += 1) {
          if (Math.abs(series[i]! - rest[i]!) <= 0.05) close += 1
        }

        return close / Math.max(1, Math.min(series.length, rest.length))
      })
    : []

  return {
    point: { peak: +Math.max(...swings).toFixed(3), frames: frames.length },
    instant: {
      bright: +percentile(
        frames.map((series) => Math.max(...series)),
        0.5,
      ).toFixed(3),
      median: +percentile(
        frames.map((series) => percentile(series, 0.5)),
        0.5,
      ).toFixed(3),
    },
    still: {
      mean: +(shares.reduce((sum, value) => sum + value, 0) / Math.max(1, shares.length)).toFixed(
        3,
      ),
      worst: +Math.min(...shares).toFixed(3),
    },
  }
}

const restRims = new Map<string, number[]>()
const report: Record<string, unknown>[] = []

for (const item of cases) {
  await send("Emulation.setDeviceMetricsOverride", {
    width: item.width,
    height: item.height,
    deviceScaleFactor: 1,
    mobile: item.width < 600,
  })
  await send("Emulation.setEmulatedMedia", {
    media: "screen",
    features: [
      { name: "prefers-color-scheme", value: item.scheme },
      {
        name: "prefers-reduced-motion",
        value: item.state.startsWith("reduced") ? "reduce" : "no-preference",
      },
    ],
  })
  let blocker: { identifier: string } | null = null
  let blocked = false

  if (item.state === "fallback") {
    const method = "Page.addScriptToEvaluateOnNewDocument"
    const installed = await send(method, {
      source: `HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply(target, self, args) { return args[0] === "webgl2" ? null : Reflect.apply(target, self, args) },
      })`,
    })

    blocker = { identifier: stringField(installed, "identifier", method) }
  }

  if (item.state === "noOrb") {
    await send("Network.enable")
    await send("Network.setBlockedURLs", { urls: ["*orb-*"] })

    blocked = true
  }

  const navigation = await send("Page.navigate", { url: origin })
  const navigationError = hasKey(navigation, "errorText") ? navigation.errorText : undefined

  if (isString(navigationError) && navigationError)
    throw new Error(`could not open ${origin}: ${navigationError}`)

  await send("Page.bringToFront")
  await Bun.sleep(1400)
  await evaluate("document.fonts.ready.then(() => true)")
  await Bun.sleep(120)

  const hasForm = Boolean(await evaluate("document.querySelector('[data-waitlist]')"))

  if (!hasForm && needsForm(item.state)) {
    console.log(`${item.name.padEnd(22)} skipped: the page has no waitlist form`)

    if (blocker)
      await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: blocker.identifier })

    if (blocked) await send("Network.setBlockedURLs", { urls: [] })

    continue
  }

  if (item.state === "fallback" || item.state === "noOrb") {
    await Bun.sleep(300)
  }

  if (item.state === "focus" || item.state === "morph" || item.state === "reducedMetal") {
    await evaluate("document.querySelector('#email').focus()")
    await Bun.sleep(item.state === "reducedMetal" ? 60 : 700)

    if (item.state === "morph") {
      await evaluate("document.querySelector('#email').blur()")
      await Bun.sleep(210)
    }
  }

  const submits =
    item.state === "sending" ||
    item.state === "done" ||
    item.state === "reducedSending" ||
    item.state === "reducedDone"

  if (submits) {
    const ok = item.state === "done" || item.state === "reducedDone"

    await evaluate(`(() => {
      const ok = ${ok}
      window.fetch = () => new Promise((resolve) => {
        if (!ok) return
        setTimeout(() => resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } })), 40)
      })
      const input = document.querySelector("#email")
      input.value = "someone@example.com"
      input.focus()
      document.querySelector("[data-waitlist]").requestSubmit()
    })()`)
    await Bun.sleep(ok ? 900 : 600)
  }

  if (blocker)
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: blocker.identifier })

  const measured = await evaluate(PROBE)

  if (!isProbeResult(measured))
    throw new Error(`${item.name}: the page probe returned an unexpected result`)

  if (submits) {
    const expected = item.state === "done" || item.state === "reducedDone" ? "done" : "sending"

    if (measured.state !== expected)
      throw new Error(`${item.name}: expected ${expected}, got ${measured.state}`)
  }

  const shot = await screenshot()
  const png = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0))

  writeFileSync(join(out, `${item.name}.png`), png)

  const bitmap = decodePng(png)
  const mark = measured.mark
  const pixels = mark ? readMark(bitmap, mark) : null
  let motion: { changed: number; percent: number; peak: number } | null = null

  if (mark && (item.state === "rest" || item.state.startsWith("reduced"))) {
    await Bun.sleep(520)

    const later = await screenshot()

    motion = changedPixels(
      bitmap,
      decodePng(Uint8Array.from(atob(later), (c) => c.charCodeAt(0))),
      mark,
    )
  }

  const field = measured.primary?.field
  const rim = field && field.width > 0 ? readRim(bitmap, field) : null
  const button = measured.primary?.button
  const rimButton = button && button.width > 0 ? readRim(bitmap, button) : null
  const key = `${item.width}-${item.scheme}`

  if (rim && item.state === "rest") restRims.set(key, rim.series)

  let rimTravel: RimTravel | null = null

  if (field && rim && item.state === "focus") {
    // A second focus run, timed from its first frame: the first crossing of the field's
    // top edge happens about 285 ms in, before the settled capture above was taken. The
    // blur and the focus are separate round trips so the animation actually restarts.
    await evaluate("document.querySelector('#email').blur()")
    await Bun.sleep(80)
    await evaluate("document.querySelector('#email').focus()")

    const frames: number[][] = []
    const until = Date.now() + 1800

    while (Date.now() < until) {
      const crop = await grabRegion(field)

      frames.push(readRim(crop.bitmap, crop.box).series)
      await Bun.sleep(40)
    }

    rimTravel = travel(frames, restRims.get(key) ?? null)
  }

  const raf = await framesPerSecond()

  if (blocked) await send("Network.setBlockedURLs", { urls: [] })

  const entry = { name: item.name, ...measured, pixels, rim, rimButton, motion, rimTravel, raf }

  report.push(entry)
  writeFileSync(join(out, `${item.name}.json`), JSON.stringify(entry, null, 2))

  const row = [
    item.name.padEnd(22),
    `overflow ${String(measured?.overflow ?? "?").padStart(4)}`,
    `fold ${String(measured?.contentBelowFold ?? "?").padStart(5)}`,
    `cls ${String(measured?.cls ?? "?").padStart(6)}`,
    `mark ${pixels ? `${String(pixels.coverage).padStart(5)}% sil ${pixels.silhouette.p95}/${pixels.silhouette.p99}` : "—"}`,
    `rim ${rim ? `${rim.lum.p05}-${rim.lum.p95} vs best p50 ${rim.contrast.p50} (<3:1 ${rim.under3}%)` : "—"}`,
    `band ${rimTravel ? `pt ${rimTravel.point.peak} inst ${rimTravel.instant.bright}/${rimTravel.instant.median} still ${rimTravel.still.mean}` : "—"}`,
    `rAF ${String(raf).padStart(3)}/s`,
    `face ${measured?.faceOpacity ?? "?"}`,
  ]

  console.log(row.join("  "))
}

writeFileSync(join(out, "measurements.json"), JSON.stringify(report, null, 2))
socket.close()
process.removeListener("exit", closeCapture)
closeCapture()
