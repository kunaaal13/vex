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
  const editableValues = [...document.querySelectorAll('[contenteditable]')]
    .filter((el) => el.isContentEditable && el.innerText)
    .map((el) => el.innerText)
  const hideEditableText = (value) => {
    let text = String(value || "")
    for (const entered of editableValues) text = text.replaceAll(entered, "[hidden]")
    return text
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
    const label = hideEditableText(el.getAttribute("aria-label") || (el.isContentEditable ? "" : el.innerText) || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || el.getAttribute("alt") || "").replace(/\\s+/g, " ").trim().slice(0, 80)
    const toggle = type === "checkbox" || type === "radio"
    controls.push({
      ref,
      kind: el.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? type || "text" : tag),
      label,
      value: null,
      href: tag === "a" ? el.getAttribute("href") : null,
      checked: toggle ? el.checked : null,
    })
  }
  const bodyText = hideEditableText(document.body ? document.body.innerText : "")
  const text = bodyText.replace(/[ \\t]+\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim()
  return { url: location.href, title: hideEditableText(document.title), text, controls }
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

/** Hosts a bot's browser may not open: this machine and private networks. */
function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "")

  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host)) return true

  if (host.startsWith("[")) {
    // Keep globally routed IPv6 addresses; mapped IPv4, loopback, link-local and unique-local
    // addresses are outside 2000::/3. 6to4 and teredo can embed private IPv4 addresses.
    const first = Number.parseInt(host.slice(1).split(":")[0] ?? "", 16) || 0

    return (
      first < 0x2000 ||
      first > 0x3fff ||
      first === 0x2002 ||
      host.startsWith("[2001:0:") ||
      host.startsWith("[2001::")
    )
  }

  const parts = host.split(".").map(Number)

  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false

  const [a = 0, b = 0] = parts

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

/** The URL to open, or an error message: http(s) to a public host only. */
export function checkUrl(raw: string): { url: string } | { error: string } {
  let url: URL

  try {
    url = new URL(raw)
  } catch {
    return { error: "Not a URL. Give a full http or https address." }
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { error: "Only http and https pages can be opened." }
  }

  if (privateHost(url.hostname)) {
    return { error: "Private and local addresses cannot be opened." }
  }

  return { url: url.href }
}
