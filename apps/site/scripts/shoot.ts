/**
 * Captures the home page at the two review widths in both appearances and
 * writes real measurements beside each PNG.
 *
 *   bun scripts/shoot.ts --out ~/.capy/work/site-shots/after
 *
 * Needs a built `dist/` and Google Chrome. No dependency beyond bun: the page
 * is served by Bun.serve and driven over the DevTools protocol.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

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
  const canvas = document.querySelector("[data-mark] canvas")
  const overlaps = []
  const textNodes = [".title", ".lede", ".aside", ".fine", ".signin"]
    .map((s) => [s, document.querySelector(s)])
    .filter(([, el]) => el)
  for (let i = 0; i < textNodes.length; i += 1) {
    for (let j = i + 1; j < textNodes.length; j += 1) {
      const a = textNodes[i][1].getBoundingClientRect()
      const b = textNodes[j][1].getBoundingClientRect()
      const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (overlap > 0.5 && vertical > 0.5) overlaps.push([textNodes[i][0], textNodes[j][0]])
    }
  }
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
    markLive: document.querySelector("[data-mark]")?.classList.contains("is-live") ?? false,
    canvas: canvas ? { width: canvas.width, height: canvas.height, box: box(canvas) } : null,
    webgl2: Boolean(document.createElement("canvas").getContext("webgl2")),
    bands,
    overlaps,
    overflowers,
    primary: {
      input: box(document.querySelector("#email")),
      button: box(q(".button, .buy-button")),
      buttonContrast: ratio(q(".button, .buy-button")),
      fieldEdge: edge(document.querySelector("#email")),
    },
    contrasts: {
      title: ratio(q("h1")),
      lede: ratio(q(".lede, .description")),
      aside: ratio(q(".aside, .plans")),
      fine: ratio(q(".fine, .privacy-note")),
      signin: ratio(q(".signin, .header-note")),
      rows: [...document.querySelectorAll(".offer-row dd, .offer-row dt")].map((el) => ratio(el)),
    },
    contentHeight: +(document.querySelector(".hero").getBoundingClientRect().height.toFixed(1) || 0),
  }
})()`

const shots = []

for (const width of [390, 1280]) {
  for (const scheme of ["dark", "light"]) {
    const height = width === 390 ? 844 : 800

    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    })
    await send("Emulation.setEmulatedMedia", {
      media: "screen",
      features: [{ name: "prefers-color-scheme", value: scheme }],
    })
    await send("Page.navigate", { url: origin })
    await send("Page.bringToFront")
    await Bun.sleep(1400)

    const probe = await send<{ result: { value: unknown }; exceptionDetails?: unknown }>(
      "Runtime.evaluate",
      {
        expression: PROBE,
        returnByValue: true,
        awaitPromise: true,
      },
    )
    const shot = await send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    })
    const name = `${width}-${scheme}`

    writeFileSync(join(out, `${name}.png`), Buffer.from(shot.data, "base64"))

    // A 2x close-up of the hero mark, for review at true detail.
    const mark =
      (
        probe.result.value as {
          canvas?: { box: { top: number; left: number; width: number; height: number } } | null
        }
      )?.canvas?.box ?? null

    if (mark) {
      const pad = 14

      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 2,
        mobile: width < 600,
      })

      const detail = await send<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        clip: {
          x: mark.left - pad,
          y: mark.top - pad,
          width: mark.width + pad * 2,
          height: mark.height + pad * 2,
          scale: 1,
        },
      })

      if (detail?.data)
        writeFileSync(join(out, `${name}-mark.png`), Buffer.from(detail.data, "base64"))

      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width < 600,
      })
    }

    writeFileSync(join(out, `${name}.json`), JSON.stringify(probe.result.value, null, 2))
    shots.push({ name, ...(probe.result.value as Record<string, unknown>) })
    console.log(`captured ${name}`)
  }
}

writeFileSync(join(out, "measurements.json"), JSON.stringify(shots, null, 2))
socket.close()
chrome.kill()
void server.stop()
