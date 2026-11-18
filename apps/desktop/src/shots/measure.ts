/**
 * The scripts the harness runs inside the captured page: one to measure what a screen renders,
 * one to put it into a state the route table names (a tab, a section).
 *
 * Both are plain JavaScript strings with no template literals, so they read as one block.
 */

/** WCAG 2.2 AA: normal text, and large text (24px, or 18.66px bold). */
export const CONTRAST_AA = 4.5
export const CONTRAST_AA_LARGE = 3

/**
 * Measures the document's overflow, its content column and gutters, every clipped box, every text
 * colour pair against its background, and the boxes of the controls a person aims at.
 */
export const MEASURE = `(() => {
  const root = document.documentElement
  // Every colour is resolved by painting it, so any syntax the engine accepts (oklab, color-mix,
  // a token with alpha) is composited exactly as it is drawn, not guessed from a regex.
  const canvas = document.createElement("canvas")
  canvas.width = 1
  canvas.height = 1
  const brush = canvas.getContext("2d", { willReadFrequently: true })
  /** Composites a stack of CSS colours in order and returns the pixel it lands on. */
  const paint = (colours) => {
    brush.clearRect(0, 0, 1, 1)
    brush.fillStyle = "#ffffff"
    brush.fillRect(0, 0, 1, 1)
    for (const colour of colours) {
      brush.fillStyle = colour
      brush.fillRect(0, 0, 1, 1)
    }
    const pixel = brush.getImageData(0, 0, 1, 1).data
    return { r: pixel[0], g: pixel[1], b: pixel[2], a: 1 }
  }
  const channel = (value) => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4)
  }
  const luminance = (colour) =>
    0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b)
  const ratioOf = (front, back) => {
    const one = luminance(front) + 0.05
    const two = luminance(back) + 0.05
    return one > two ? one / two : two / one
  }
  const hex = (colour) =>
    "#" + [colour.r, colour.g, colour.b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")

  /** The opacity an element is actually painted at, its ancestors included. */
  const opacityOf = (element) => {
    let open = 1
    for (let node = element; node; node = node.parentElement) open *= Number(getComputedStyle(node).opacity)
    return open
  }

  const transparent = (value) => value === "rgba(0, 0, 0, 0)" || value === "transparent"

  /** The fills behind an element, outermost first, ending at the page's own paper. */
  const stack = (element) => {
    const fills = []
    let image = false
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.backgroundImage !== "none") image = true
      if (transparent(style.backgroundColor)) continue
      fills.unshift(style.backgroundColor)
    }
    return { fills, image }
  }

  const seen = new Set()
  const failures = []
  const inkBoxes = []
  let checked = 0
  let worst = { ratio: 99, text: "" }

  for (const element of document.querySelectorAll("body *")) {
    const own = [...element.childNodes].filter(
      (node) => node.nodeType === 3 && (node.textContent || "").trim().length > 1,
    )
    if (own.length === 0) continue
    const rect = element.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4) continue
    const style = getComputedStyle(element)
    if (style.visibility === "hidden" || Number(style.opacity) < 0.1) continue
    if (element.getAttribute("aria-hidden") === "true") continue
    if (element.closest("[aria-hidden='true']")) continue
    const size = parseFloat(style.fontSize)
    if (!size || size < 8) continue
    const fill = stack(element)
    if (fill.image) continue
    checked += 1
    const weight = Number(style.fontWeight) || 400
    const large = size >= 24 || (size >= 18.66 && weight >= 700)
    const back = paint(fill.fills)
    const ink = paint([...fill.fills, style.color])
    const ratio = ratioOf(ink, back)
    const text = (element.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 48)
    if (ratio < worst.ratio) worst = { ratio: Number(ratio.toFixed(2)), text }
    // A panel folded shut paints nothing on purpose; the number is about text that is on its way
    // in, so the opacity inherited from anything above it has to be open first.
    const inside =
      rect.x >= 0 &&
      rect.y >= 0 &&
      rect.right <= window.innerWidth + 1 &&
      rect.bottom <= window.innerHeight + 1

    if (
      inkBoxes.length < 60 &&
      text.length > 0 &&
      inside &&
      rect.width > 8 &&
      rect.height > 8 &&
      opacityOf(element) >= 0.1
    ) {
      inkBoxes.push({
        text,
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        ink: Number((luminance(back) - luminance(ink)).toFixed(4)),
        back: Number(luminance(back).toFixed(4)),
      })
    }
    if (ratio + 0.005 < (large ? 3 : 4.5)) {
      const key = hex(ink) + "|" + hex(back) + "|" + Math.round(size) + "|" + weight
      if (seen.has(key)) continue
      seen.add(key)
      failures.push({
        text,
        ratio: Number(ratio.toFixed(2)),
        size: Math.round(size * 10) / 10,
        weight,
        color: hex(ink),
        background: hex(back),
      })
    }
  }

  const heading = document.querySelector("main h1") || document.querySelector("h1")
  let column = heading
  while (column && column !== document.body) {
    const style = getComputedStyle(column)
    if (style.maxWidth !== "none" && parseFloat(style.maxWidth) > 0) break
    column = column.parentElement
  }
  const narrow = !column || column === document.body || column.getBoundingClientRect().width < 200

  if (narrow) {
    // No heading to walk up from (a chat's column has none): take the widest capped box, which is
    // the page's own column rather than a control inside it.
    let widest = 0
    column = null
    for (const element of document.querySelectorAll("main *, main")) {
      const style = getComputedStyle(element)
      const width = element.getBoundingClientRect().width
      if (style.maxWidth === "none" || width <= widest) continue
      widest = width
      column = element
    }
  }
  const box = column && column !== document.body ? column.getBoundingClientRect() : null
  const cap = box ? parseFloat(getComputedStyle(column).maxWidth) : null

  // A box that hides its own overflow can cut content off in either direction. Sideways is a
  // layout defect; downward in a scroller is the scroll position, so it is measured only where
  // the box is not a scroller and the content underneath is taller than the box.
  const clipped = []
  for (const element of document.querySelectorAll("body *")) {
    if (element.clientWidth < 8 || element.clientHeight < 8) continue
    const style = getComputedStyle(element)
    const hidesX = style.overflowX === "hidden" || style.overflowX === "clip"
    const hidesY = style.overflowY === "hidden" || style.overflowY === "clip"
    if (!hidesX && !hidesY) continue
    if (style.textOverflow === "ellipsis" || style.getPropertyValue("-webkit-line-clamp") !== "none") continue
    const sideways = hidesX && element.scrollWidth > element.clientWidth + 1
    // A button sized to its icon and line clips a pixel or two to rounding; content a person
    // cannot reach is tens of pixels, not two.
    const downward = hidesY && element.scrollHeight > element.clientHeight + 8
    if (!sideways && !downward) continue
    const name = element.tagName.toLowerCase() + (element.classList.length ? "." + [...element.classList].slice(0, 2).join(".") : "")
    const which = sideways ? "sideways" : "down " + (element.scrollHeight - element.clientHeight) + "px"
    clipped.push(
      name + " " + which + ": " + (element.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 60),
    )
    if (clipped.length === 5) break
  }

  // How much of the page a person has to scroll, taken from the page's own scrolling container:
  // the shell scrolls inside its main area, so the document's own height stays at the window.
  let focused = null
  let room = 0
  for (const element of document.querySelectorAll("body *")) {
    const style = getComputedStyle(element)
    if (style.overflowY !== "auto" && style.overflowY !== "scroll") continue
    const spare = element.scrollHeight - element.clientHeight
    if (spare <= room) continue
    room = spare
    focused = element
  }
  const scroll = {
    height: focused ? focused.scrollHeight : root.scrollHeight,
    viewport: focused ? focused.clientHeight : root.clientHeight,
    room,
    sideways: root.scrollWidth > root.clientWidth + 1,
    scrolls: room > 0,
    container: focused
      ? focused.tagName.toLowerCase() + (focused.classList.length ? "." + [...focused.classList].slice(0, 2).join(".") : "")
      : null,
  }

  const targets = "a, button, input, textarea, select, [role='button'], [role='tab'], [role='menuitem'], h1, h2, h3, img"
  const boxes = []
  const counts = new Map()
  for (const element of document.querySelectorAll(targets)) {
    const rect = element.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    if (rect.bottom < 0 || rect.top > window.innerHeight * 2) continue
    const style = getComputedStyle(element)
    if (style.visibility === "hidden" || Number(style.opacity) < 0.1) continue
    const label = (
      element.getAttribute("aria-label") ||
      element.getAttribute("placeholder") ||
      element.innerText ||
      element.getAttribute("alt") ||
      ""
    ).replace(/\\s+/g, " ").trim().slice(0, 40)
    const key = element.tagName.toLowerCase() + "|" + label
    const nth = (counts.get(key) || 0) + 1
    counts.set(key, nth)
    boxes.push({
      key: key + "|" + nth,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
    if (boxes.length === 80) break
  }

  return {
    system: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    column: box
      ? {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
          maxWidth: Number.isNaN(cap) ? null : Math.round(cap),
          gutterLeft: Math.round(box.x),
          gutterRight: Math.round(window.innerWidth - box.x - box.width),
        }
      : null,
    overflow: root.scrollWidth > root.clientWidth + 1,
    clipped,
    scroll,
    contrast: { checked, failures, worst: worst.ratio === 99 ? null : worst },
    // A frame caught mid entrance is a picture of a transition, not of the screen, so the count
    // has to be zero and the text has to paint the ink its own colour promises.
    ink: inkBoxes,
    boxes,
    text: document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 200),
  }
})()`

/**
 * Clicks the visible control whose text or label is `label`, so a capture can show a tab or a
 * section the route alone does not open. Resolves to whether one was found.
 */
export const clickByText = (label: string) => `(() => {
  const wanted = ${JSON.stringify(label)}.toLowerCase()
  const text = (element) =>
    (element.innerText || element.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().toLowerCase()
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    return rect.width >= 2 && rect.height >= 2
  }
  // The page's own control first: the sidebar repeats names like "Settings", and clicking the
  // navigation item walks off the screen this route is about.
  const inPage = "main button, main [role='tab'], main [role='button'], main [role='menuitem']"
  const anywhere = "button, [role='tab'], [role='button'], [role='menuitem']"
  for (const selector of [inPage, anywhere]) {
    for (const element of document.querySelectorAll(selector)) {
      if (!visible(element) || text(element) !== wanted) continue
      element.click()
      return true
    }
  }
  return false
})()`
