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
const port = 9333
const chrome = Bun.spawn(
  [
    CHROME,
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(out, ".chrome")}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "about:blank",
  ],
  { stdout: "ignore", stderr: "pipe" },
)

async function target(): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })

      if (res.ok)
        return (await res.json().then((body: { webSocketDebuggerUrl: string }) => body))
          .webSocketDebuggerUrl
    } catch {
      await Bun.sleep(100)
    }
  }

  throw new Error("chrome did not answer")
}

const socket = new WebSocket(await target())

await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve)
  socket.addEventListener("error", reject)
})

let id = 0
const pending = new Map<number, (value: unknown) => void>()

socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown }
  const settle = message.id === undefined ? undefined : pending.get(message.id)

  if (settle) {
    pending.delete(message.id)
    settle(message.result)
  }
})

function send<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  id += 1

  return new Promise<T>((resolve) => {
    pending.set(id, resolve as (value: unknown) => void)
    socket.send(JSON.stringify({ id, method, params }))
  })
}

await send("Page.enable")
await send("Runtime.enable")
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.__cls = 0; new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__cls += entry.value
  }).observe({ type: "layout-shift", buffered: true })`,
})

async function evaluate(expression: string) {
  const reply = await send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
  )

  return reply?.result?.value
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
  const controls = [".field, #email", ".button"].map((s) => q(s)).filter(Boolean)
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
    mark: box(markHost),
    metal: metal ? { ...box(metal), opacity: getComputedStyle(metal).opacity, width: metal.width, height: metal.height } : null,
    orb: orb ? { ...box(orb), visibility: getComputedStyle(orb).visibility, width: orb.width, height: orb.height } : null,
    bands,
    overlaps,
    overflowers,
    clipped,
    primary: {
      field: box(q(".field")),
      input: box(document.querySelector("#email")),
      button: box(q(".button, .buy-button")),
      buttonContrast: (() => {
        const el = q(".button, .buy-button")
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
      fieldEdge: edge(document.querySelector("#email")),
      inputContrast: ratio(document.querySelector("#email")),
      placeholderContrast: (() => {
        const el = document.querySelector("#email")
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
  const out = new Uint8Array(width * height * 4)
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

      out[d] = current[s]!
      out[d + 1] = channels > 1 ? current[s + 1]! : current[s]!
      out[d + 2] = channels > 2 ? current[s + 2]! : current[s]!
      out[d + 3] = channels === 4 ? current[s + 3]! : 255
    }

    previous = current
  }

  return { width, height, data: out }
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

  const sorted = [...values].sort((a, b) => a - b)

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

  const inkValues = [...inks].sort((a, b) => a - b)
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

/** The metal rim: its luminance range, and its contrast against the field and the page. */
function readRim(bitmap: Bitmap, field: Box) {
  const samples: number[] = []
  const from = Math.round(field.top + field.height * 0.25)
  const to = Math.round(field.top + field.height * 0.75)

  for (let y = from; y <= to; y += 1) samples.push(luminanceAt(bitmap, field.left + 1, y))

  for (
    let x = Math.round(field.left + field.width * 0.1);
    x <= field.left + field.width * 0.9;
    x += 1
  ) {
    samples.push(luminanceAt(bitmap, x, field.top + field.height - 1))
  }

  const fill = luminanceAt(bitmap, field.right - 10, field.top + field.height / 2)
  const page = luminanceAt(bitmap, field.left + 40, field.top - 12)

  return {
    min: +percentile(samples, 0.05).toFixed(3),
    median: +percentile(samples, 0.5).toFixed(3),
    max: +percentile(samples, 0.95).toFixed(3),
    vsFill: contrastOf(percentile(samples, 0.05), fill),
    vsFillPeak: contrastOf(percentile(samples, 0.95), fill),
    vsPage: contrastOf(percentile(samples, 0.95), page),
    series: samples.filter((_, index) => index % 4 === 0).map((value) => +value.toFixed(3)),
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
  mark: Box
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

interface Case {
  name: string
  width: number
  height: number
  scheme: "dark" | "light"
  state: "rest" | "focus" | "morph" | "sending" | "done" | "reduced" | "reducedMetal" | "fallback"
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
      "fallback",
    ] as const) {
      cases.push({ name: `${width}-${scheme}-${state}`, width, height, scheme, state })
    }
  }
}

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

  if (item.state === "fallback") {
    const installed = await send<{ identifier: string }>("Page.addScriptToEvaluateOnNewDocument", {
      source: `HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply(target, self, args) { return args[0] === "webgl2" ? null : Reflect.apply(target, self, args) },
      })`,
    })

    blocker = installed
  }

  await send("Page.navigate", { url: origin })
  await send("Page.bringToFront")
  await Bun.sleep(1400)

  if (item.state === "fallback") {
    await Bun.sleep(300)
  }

  if (item.state === "focus" || item.state === "morph" || item.state === "reducedMetal") {
    await evaluate("document.querySelector('#email')?.focus()")
    await Bun.sleep(item.state === "morph" ? 90 : item.state === "reducedMetal" ? 60 : 420)
  }

  if (item.state === "sending" || item.state === "done") {
    await evaluate(`(() => {
      const ok = ${item.state === "done"}
      window.fetch = () => new Promise((resolve) => {
        if (!ok) return
        setTimeout(() => resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } })), 40)
      })
      const input = document.querySelector("#email")
      input.value = "someone@example.com"
      input.focus()
      document.querySelector("[data-waitlist]").requestSubmit()
    })()`)
    await Bun.sleep(item.state === "done" ? 900 : 600)
  }

  if (blocker)
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: blocker.identifier })

  const probe = await send<{ result: { value: unknown }; exceptionDetails?: unknown }>(
    "Runtime.evaluate",
    { expression: PROBE, returnByValue: true, awaitPromise: true },
  )
  // SAFETY: PROBE is this file's own script; its literals match ProbeResult.
  const measured = probe.result.value as ProbeResult

  const shot = await send<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  })
  const png = Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0))

  writeFileSync(join(out, `${item.name}.png`), png)

  const bitmap = decodePng(png)
  const mark = measured.mark
  const pixels = mark ? readMark(bitmap, mark) : null
  let motion: { changed: number; percent: number; peak: number } | null = null

  if (mark && (item.state === "rest" || item.state.startsWith("reduced"))) {
    await Bun.sleep(520)

    const later = await send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    })

    motion = changedPixels(
      bitmap,
      decodePng(Uint8Array.from(atob(later.data), (c) => c.charCodeAt(0))),
      mark,
    )
  }

  const field = measured.primary?.field

  const rim = field && field.width > 0 ? readRim(bitmap, field) : null

  let rimShift: { mean: number; peak: number } | null = null

  if (field && item.state === "focus") {
    const first = rim ? readRim(bitmap, field) : null

    await Bun.sleep(150)

    const later = await send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    })
    const second = readRim(
      decodePng(Uint8Array.from(atob(later.data), (c) => c.charCodeAt(0))),
      field,
    )

    if (first) {
      let sum = 0
      let peak = 0

      for (let index = 0; index < Math.min(first.series.length, second.series.length); index += 1) {
        const delta = Math.abs(first.series[index] - second.series[index])

        sum += delta

        if (delta > peak) peak = delta
      }

      rimShift = {
        mean: +(sum / Math.max(1, first.series.length)).toFixed(3),
        peak: +peak.toFixed(3),
      }
    }
  }

  const entry = { name: item.name, ...measured, pixels, rim, motion, rimShift }

  report.push(entry)
  writeFileSync(join(out, `${item.name}.json`), JSON.stringify(entry, null, 2))

  const row = [
    item.name.padEnd(18),
    `overflow ${String(measured && "overflow" in measured ? measured.overflow : "?").padStart(4)}`,
    `fold ${String(measured.contentBelowFold ?? "?").padStart(5)}`,
    `cls ${String(measured.cls ?? "?").padStart(5)}`,
    `mark ${pixels ? `${String(pixels.coverage).padStart(5)}% dots ${String(pixels.dots).padStart(3)} r ${pixels.radius.p10}/${pixels.radius.p50}/${pixels.radius.p90}` : "—"}`,
    `rim ${rim ? `${rim.min.toFixed(2)}..${rim.max.toFixed(2)} vs fill ${rim.vsFill}..${rim.vsFillPeak}` : "—"}`,
    `move ${motion ? `${String(motion.percent).padStart(5)}%` : "    —"}`,
  ]

  console.log(row.join("  "))
}

writeFileSync(join(out, "measurements.json"), JSON.stringify(report, null, 2))
socket.close()
chrome.kill()
server.stop()
