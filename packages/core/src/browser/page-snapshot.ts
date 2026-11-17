import { z } from "zod"

/** Characters of page text per snapshot part; `browser_snapshot` pages through the rest. */
export const PART_CHARS = 6000

/** Controls listed per snapshot, so a huge page cannot flood the model. */
export const MAX_CONTROLS = 150

/**
 * Runs inside the page (`page.evaluate`): numbers every visible control with `data-kb-ref`, which
 * click and type find it by, and returns the page as data. A string, so this package needs no DOM types.
 */
export const COLLECT_PAGE = `(() => {
  const selector = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [role=combobox], [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only]'
  const visible = (el) => {
    const box = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none"
  }
  const editables = [...document.querySelectorAll('[contenteditable]')]
    .filter((el) => el.isContentEditable && el.innerText)
  const normalize = (value) => value.replace(/\\s+/g, " ").trim()
  const editableValues = editables.map((el) => normalize(el.innerText)).filter(Boolean)
  const contains = (value, values) => {
    const normalized = normalize(value)
    return values.some((editable) => normalized.includes(editable))
  }
  // Mask the whole field even for a one-character value. A short value can hide an otherwise useful label.
  const maskField = (value) => (value && contains(value, editableValues) ? "[hidden]" : value)
  const readWithoutEditables = (read) => {
    const saved = editables.map((el) => el.style.display)
    const priorities = editables.map((el) => el.style.getPropertyPriority("display"))
    for (const el of editables) el.style.setProperty("display", "none")
    try {
      return read()
    } finally {
      editables.forEach((el, i) => { el.style.setProperty("display", saved[i] || "", priorities[i] || "") })
    }
  }
  for (const el of document.querySelectorAll("[data-kb-ref]")) el.removeAttribute("data-kb-ref")
  const controls = []
  for (const el of document.querySelectorAll(selector)) {
    if (controls.length >= ${MAX_CONTROLS}) break
    if (el.disabled || !visible(el)) continue
    const ref = controls.length + 1
    const tag = el.tagName.toLowerCase()
    const type = (el.getAttribute("type") || "").toLowerCase()
    el.setAttribute("data-kb-ref", String(ref))
    const label = maskField(readWithoutEditables(() => el.getAttribute("aria-label") || (el.isContentEditable ? "" : el.innerText) || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || el.getAttribute("alt") || "")).replace(/\\s+/g, " ").trim().slice(0, 80)
    const toggle = type === "checkbox" || type === "radio"
    controls.push({
      ref,
      kind: el.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? type || "text" : tag),
      label,
      value: null,
      href: tag === "a" ? maskField(el.getAttribute("href")) : null,
      checked: toggle ? el.checked : null,
    })
  }
  const bodyText = readWithoutEditables(() => document.body ? document.body.innerText : "")
  // Map each character of the normalized body to its source line, so a value mirrored across
  // lines masks every line it touches instead of slipping past a per-line check.
  const lines = bodyText.split("\\n")
  let normalized = ""
  const origin = []
  let line = 0
  let pendingSpace = false
  for (let i = 0; i < bodyText.length; i++) {
    const ch = bodyText[i]
    if (ch === "\\n") { line++; pendingSpace = normalized.length > 0; continue }
    if (/\\s/.test(ch)) { pendingSpace = normalized.length > 0; continue }
    if (pendingSpace) { normalized += " "; origin.push(-1); pendingSpace = false }
    normalized += ch
    origin.push(line)
  }
  const masked = lines.map(() => false)
  for (const value of editableValues) {
    let from = 0
    let at
    while ((at = normalized.indexOf(value, from)) !== -1) {
      for (let p = at; p < at + value.length; p++) {
        const source = origin[p]
        if (source >= 0) masked[source] = true
      }
      from = at + 1
    }
  }
  // Mask whole lines only, never part of an ordinary one.
  const text = lines
    .map((text, i) => (masked[i] ? "[hidden]" : text))
    .join("\\n")
    .replace(/[ \\t]+\\n/g, "\\n")
    .replace(/\\n{3,}/g, "\\n\\n")
    .trim()
  return { url: maskField(location.href), title: maskField(document.title), text, controls }
})()`

const Control = z.object({
  ref: z.int(),
  kind: z.string(),
  label: z.string(),
  value: z.string().nullable(),
  href: z.string().nullable(),
  checked: z.boolean().nullable(),
})

/** What `COLLECT_PAGE` returns. */
export const PageData = z.object({
  url: z.string(),
  title: z.string(),
  text: z.string(),
  controls: z.array(Control),
})

export type PageData = z.infer<typeof PageData>

/** Hide credentials and query or fragment values before showing a URL to the model. */
export function safePageUrl(raw: string, base?: string): string {
  try {
    const url = base ? new URL(raw, base) : new URL(raw)

    if (url.protocol !== "http:" && url.protocol !== "https:") return ""

    url.username = ""
    url.password = ""

    for (const name of new Set(url.searchParams.keys())) url.searchParams.set(name, "[hidden]")

    if (url.hash) url.hash = "#[hidden]"

    return url.href
  } catch {
    return ""
  }
}

function describe(control: z.infer<typeof Control>, base: string): string {
  const parts = [`[${control.ref}] ${control.kind}`]

  if (control.label) parts.push(JSON.stringify(control.label))

  const href = control.href ? safePageUrl(control.href, base) : ""

  if (href) parts.push(`→ ${href}`)

  if (control.value) parts.push(`(value: ${JSON.stringify(control.value)})`)

  if (control.checked !== null) parts.push(control.checked ? "(checked)" : "(unchecked)")

  return parts.join(" ")
}

/** The page as the model reads it: where it is, one part of its text, and its numbered controls. */
export function formatSnapshot(page: PageData, part = 1): string {
  const parts = Math.max(1, Math.ceil(page.text.length / PART_CHARS))
  const shown = Math.min(Math.max(1, part), parts)
  const text = page.text.slice((shown - 1) * PART_CHARS, shown * PART_CHARS)

  return [
    `${page.title || "(untitled)"} — ${safePageUrl(page.url)}`,
    "",
    parts > 1
      ? `Text (part ${shown} of ${parts}; browser_snapshot page ${shown + 1} for more):`
      : "Text:",
    text || "(no text)",
    "",
    page.controls.length > 0 ? "Controls:" : "Controls: none",
    ...page.controls.map((control) => describe(control, page.url)),
  ].join("\n")
}
