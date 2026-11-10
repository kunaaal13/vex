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
  const selector = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [role=combobox], [contenteditable=""], [contenteditable=true]'
  const visible = (el) => {
    const box = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none"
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
    const label = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || el.getAttribute("alt") || "").replace(/\\s+/g, " ").trim().slice(0, 80)
    const toggle = type === "checkbox" || type === "radio"
    controls.push({
      ref,
      kind: el.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? type || "text" : tag),
      label,
      value: (tag === "input" && !toggle && type !== "submit" && type !== "button") || tag === "textarea" || tag === "select" ? String(el.value).slice(0, 80) : null,
      href: tag === "a" ? el.getAttribute("href") : null,
      checked: toggle ? el.checked : null,
    })
  }
  const text = (document.body ? document.body.innerText : "").replace(/[ \\t]+\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim()
  return { url: location.href, title: document.title, text, controls }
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

function describe(control: z.infer<typeof Control>): string {
  const parts = [`[${control.ref}] ${control.kind}`]

  if (control.label) parts.push(JSON.stringify(control.label))

  if (control.href && !control.href.startsWith("javascript:")) parts.push(`→ ${control.href}`)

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
    `${page.title || "(untitled)"} — ${page.url}`,
    "",
    parts > 1
      ? `Text (part ${shown} of ${parts}; browser_snapshot page ${shown + 1} for more):`
      : "Text:",
    text || "(no text)",
    "",
    page.controls.length > 0 ? "Controls:" : "Controls: none",
    ...page.controls.map(describe),
  ].join("\n")
}

/** Hosts a bot's browser may not open: this machine and private networks. */
const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[::1\]|\[f[cd])/i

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

  if (PRIVATE_HOST.test(url.hostname)) {
    return { error: "Private and local addresses cannot be opened." }
  }

  return { url: url.href }
}
