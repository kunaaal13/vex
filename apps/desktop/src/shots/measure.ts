/**
 * The scripts the harness runs inside the captured page: one to measure what a screen renders,
 * one to put it into a state the route table names (a tab, a section).
 *
 * Both are plain JavaScript strings with no template literals, so they read as one block.
 */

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

  // The vocabulary a screen shares with the other screens, as numbers. Drift is invisible one
  // screen at a time, since a 28px title here and a 24px title there each pass their own entry;
  // recorded per screen, two screens can be held against each other, and a token change can be
  // shown to reach every screen that carries the class.
  // The nearest component that is not the shell: page content carries no data-slot of its own, and
  // the frame around it would otherwise answer for every element on every screen.
  const SHELL = new Set(["sidebar", "sidebar-inset", "sidebar-inner", "sidebar-wrapper"])
  const slotOf = (element) => {
    for (let node = element; node; node = node.parentElement) {
      const slot = node.getAttribute("data-slot")
      if (slot && !SHELL.has(slot)) return slot
    }
    return ""
  }
  // Where the element sits: the page's own content, or chrome that every screen shares. The rail
  // repeats on all forty screens, so counting it with the page would hide the page's own drift.
  const outlet = document.querySelector("[data-route-view]")
  const areaOf = (element) => {
    if (element.closest("[data-slot='sidebar']")) return "sidebar"
    if (element.closest("[data-app-bar]")) return "header"
    if (outlet && !outlet.contains(element) && element.closest("[data-slot='sidebar-wrapper']")) return "shell"
    if (element.closest("main:not([data-slot='sidebar-inset'])")) return "main"
    if (element.closest("header")) return "header"
    return "page"
  }
  // An SVG element has no innerText, and every icon on a screen is one of these.
  const nameOf = (element) =>
    (element.getAttribute("aria-label") || element.innerText || element.textContent || "")
      .replace(/\\s+/g, " ")
      .trim()
      .slice(0, 24)
  const styles = { type: [], shape: [], fields: [], focus: [] }
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4) return false
    const style = getComputedStyle(element)
    if (style.visibility === "hidden" || Number(style.opacity) < 0.1) return false
    if (element.closest("[aria-hidden='true']")) return false
    return true
  }
  const typeOf = (element) => {
    const style = getComputedStyle(element)
    return {
      slot: slotOf(element),
      area: areaOf(element),
      tag: element.tagName.toLowerCase(),
      size: Math.round(parseFloat(style.fontSize) * 10) / 10,
      weight: Number(style.fontWeight) || 400,
    }
  }

  for (const element of document.querySelectorAll("body *")) {
    if (!visible(element)) continue
    const own = [...element.childNodes].filter(
      (node) => node.nodeType === 3 && (node.textContent || "").trim().length > 1,
    )
    if (own.length === 0) continue
    styles.type.push({
      ...typeOf(element),
      text: (element.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 28),
    })
    if (styles.type.length === 160) break
  }

  for (const element of document.querySelectorAll("body *")) {
    if (!visible(element)) continue
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    const radius = Math.min(Math.round(parseFloat(style.borderTopLeftRadius) || 0), 9999)
    const border = parseFloat(style.borderTopWidth) || 0
    if (radius === 0 && border === 0) continue
    styles.shape.push({
      slot: slotOf(element),
      area: areaOf(element),
      tag: element.tagName.toLowerCase(),
      label: nameOf(element),
      radius: radius,
      border: Math.round(border * 10) / 10,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
    if (styles.shape.length === 120) break
  }

  // A label and its field are one unit, and the space between them is the number that makes two
  // forms look like one form.
  for (const control of document.querySelectorAll(
    "input, textarea, [data-slot='select-trigger'], [data-slot='switch']",
  )) {
    if (!visible(control)) continue
    const id = control.getAttribute("id")
    const label = control.labels?.[0] ?? (id ? document.querySelector("label[for='" + CSS.escape(id) + "']") : null)
    if (!label) continue
    const rect = control.getBoundingClientRect()
    const labelType = typeOf(label)
    styles.fields.push({
      label: (label.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 28),
      slot: labelType.slot,
      area: labelType.area,
      size: labelType.size,
      weight: labelType.weight,
      gap: Math.round(rect.top - label.getBoundingClientRect().bottom),
      controlHeight: Math.round(rect.height),
      control: slotOf(control),
    })
    if (styles.fields.length === 16) break
  }

  // Sample focus-visible declarations without moving focus and changing the captured page.
  // A missing declaration can still have a browser ring or a ring drawn by an ancestor.
  const rings = []
  const collect = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue
      if (rule.cssRules) collect(rule.cssRules)
      const selector = rule.selectorText
      if (!selector || !selector.includes(":focus-visible")) continue
      rings.push(rule)
    }
  }
  for (const sheet of document.styleSheets) {
    try {
      collect(sheet.cssRules)
    } catch {
      // A sheet that is not same-origin has no rules to read, and no ring to compare.
    }
  }
  const ringOf = (element) => {
    const declared = new Map()
    for (const rule of rings) {
      const selectors = rule.selectorText.replace(/::?focus-visible/g, "").split(",")
      const matched = selectors.some((one) => {
        const part = one.trim()
        if (part === "") return true
        try {
          return element.matches(part)
        } catch {
          return false
        }
      })
      if (!matched) continue
      for (let index = 0; index < rule.style.length; index += 1) {
        const property = rule.style[index]
        if (!/ring|outline|shadow/.test(property)) continue
        const value = rule.style.getPropertyValue(property).trim()
        // A reset rule declares the same properties with no value; an empty one says nothing
        // about the ring and must not overwrite the rule that does.
        if (value === "") continue
        declared.set(property, value)
      }
    }
    if (declared.size === 0) return { ring: null, outline: null }
    // A ring written as the outline shorthand never answers for its own longhands, so the
    // shorthand is carried as one value rather than read as three empty ones.
    const outline = [...declared]
      .filter(([property]) => property.startsWith("outline"))
      .map(([property, value]) => (property === "outline" ? value : property + ": " + value))
      .map((value) => value.replace(/var\\(--ring\\)/g, "ring"))
      .join(", ")
    const ring = [...declared]
      .filter(([property]) => !property.startsWith("outline"))
      .map(([property, value]) => property.replace(/^--tw-/, "") + "=" + value)
      .join(", ")
    return { ring: ring.slice(0, 90) || null, outline: outline.slice(0, 90) || null }
  }

  const focusCounts = new Map()
  const focusables = "button, a[href], input, textarea, select, summary, [contenteditable='true'], [tabindex]"
  for (const element of document.querySelectorAll(focusables)) {
    if (element.tabIndex < 0 || element.matches(":disabled") || !visible(element)) continue
    const area = areaOf(element)
    const count = focusCounts.get(area) ?? 0
    if (count >= 16) continue
    styles.focus.push({
      slot: slotOf(element),
      area,
      tag: element.tagName.toLowerCase(),
      label: nameOf(element),
      ...ringOf(element),
    })
    focusCounts.set(area, count + 1)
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
    styles,
    text: document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 200),
  }
})()`

/**
 * Clicks the visible control whose text or label is `label`, so a capture can show a tab or a
 * section the route alone does not open. Resolves to whether one was found.
 */
export const clickByText = (label: string) => `(() => {
  const wanted = ${JSON.stringify(label)}.toLowerCase()
  const squash = (value) => (value || "").replace(/\\s+/g, " ").trim().toLowerCase()
  const text = (element) => squash(element.innerText || element.getAttribute("aria-label"))
  // A control with visible text can still be named by its aria-label (the account menu).
  const named = (element) => text(element) === wanted || squash(element.getAttribute("aria-label")) === wanted
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    return rect.width >= 2 && rect.height >= 2
  }
  // The page's own control first: the sidebar repeats names like "Settings", and clicking the
  // navigation item walks off the screen this route is about.
  const inPage =
    "main button, main [role='tab'], main [role='radio'], main [role='button'], main [role='menuitem']"
  const anywhere = "button, [role='tab'], [role='radio'], [role='button'], [role='menuitem']"
  for (const selector of [inPage, anywhere]) {
    for (const element of document.querySelectorAll(selector)) {
      if (!visible(element) || !named(element)) continue
      element.click()
      return true
    }
  }
  return false
})()`

/**
 * Presses a shortcut such as `"mod+k"` in the page, on the focused element so a field that claims
 * the key sees it first; `mod` is ⌘ (the page reads ⌘ or Ctrl as mod). Answers whether the page
 * took it: false when nothing listened and the event went unhandled.
 */
export const pressKeys = (combo: string) => `(() => {
  const parts = ${JSON.stringify(combo)}.toLowerCase().split("+")
  const key = parts.at(-1)
  const event = new KeyboardEvent("keydown", {
    key,
    code: key.length === 1 ? "Key" + key.toUpperCase() : key,
    metaKey: parts.includes("mod") || parts.includes("meta"),
    ctrlKey: parts.includes("ctrl"),
    shiftKey: parts.includes("shift"),
    altKey: parts.includes("alt"),
    bubbles: true,
    cancelable: true,
  })
  const target = document.activeElement || document.body
  target.dispatchEvent(event)
  return event.defaultPrevented
})()`
