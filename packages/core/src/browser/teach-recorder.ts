import { z } from "zod"

import { safePageUrl } from "./page-snapshot"

/** The page function the recorder reports through (`page.exposeFunction`); survives navigations. */
export const TEACH_BINDING = "__kriyabotTeach"

/** Events kept per recording; older ones drop first. */
export const MAX_TEACH_EVENTS = 300

/** Events a recording hands the model; the newest are kept. */
const EVENTS_SHOWN = 150

/**
 * Runs in every page of the tab while recording (`evaluateOnNewDocument` plus once in the open
 * page): reports clicks, field changes and form submits through `TEACH_BINDING`. Field values
 * are not read, since a site may use an unmarked text field for a password or code. A string, so
 * this package needs no DOM types.
 */
export const RECORDER = `(() => {
  if (window.__kriyabotTeachOn) return
  window.__kriyabotTeachOn = true
  const CLICKABLE = "a,button,input,select,textarea,label,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=switch],[onclick]"
  const text = (value, max) => {
    let safe = String(value || "")
    for (const el of document.querySelectorAll('[contenteditable]')) {
      if (!el.isContentEditable) continue
      const entered = el.innerText
      if (entered) safe = safe.replaceAll(entered, "[hidden]")
    }
    return safe.replace(/\\s+/g, " ").trim().slice(0, max)
  }
  const send = (event) => {
    try { window.${TEACH_BINDING}(JSON.stringify({ ...event, url: location.href, at: Date.now() })) } catch {}
  }
  const describe = (el) => {
    if (!el || !el.tagName) return {}
    const label = el.labels && el.labels[0] ? el.labels[0].innerText : ""
    return {
      tag: el.tagName.toLowerCase(),
      text: el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? undefined : text(el.innerText, 80) || undefined,
      label: text(el.getAttribute("aria-label") || label || el.getAttribute("title") || el.getAttribute("placeholder"), 80) || undefined,
      name: el.getAttribute("name") || undefined,
      role: el.getAttribute("role") || undefined,
      href: el.getAttribute("href") || undefined,
    }
  }
  addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target.closest(CLICKABLE) || e.target : null
    send({ t: "click", el: describe(target) })
  }, true)
  addEventListener("change", (e) => {
    const el = e.target
    if (!el || !el.tagName) return
    const toggle = el.type === "checkbox" || el.type === "radio"
    const value = toggle ? String(el.checked) : "[hidden]"
    send({ t: "input", el: describe(el), value })
  }, true)
  addEventListener("submit", (e) => send({ t: "submit", el: describe(e.target) }), true)
  send({ t: "page", title: text(document.title, 120) })
})()`

/** One thing the user did while recording, as the recorder reports it. */
export const TeachEvent = z.object({
  t: z.enum(["page", "click", "input", "submit"]),
  url: z.string(),
  at: z.number(),
  title: z.string().optional(),
  value: z.string().optional(),
  el: z.record(z.string(), z.string().optional()).optional(),
})

export type TeachEvent = z.infer<typeof TeachEvent>

/** What a recording holds: the pages the tab went through and what the user did on them. */
export interface TeachRecording {
  pages: { url: string; title: string }[]
  events: TeachEvent[]
}

/** One recorder report, or null when the page sent something else. */
export function parseTeachEvent(json: string): TeachEvent | null {
  try {
    const parsed = TeachEvent.safeParse(JSON.parse(json))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function elementText(el: TeachEvent["el"], pageUrl: string): string {
  if (!el) return "something"

  const name =
    el.label ??
    el.text ??
    el.name ??
    (el.href && safePageUrl(el.href, pageUrl)) ??
    el.role ??
    el.tag ??
    "something"

  return `${el.tag ?? "element"} "${name}"`
}

function eventLine(event: TeachEvent): string {
  if (event.t === "page")
    return `opened ${safePageUrl(event.url)}${event.title ? ` (${event.title})` : ""}`

  if (event.t === "click") return `clicked ${elementText(event.el, event.url)}`

  if (event.t === "submit") return `submitted ${elementText(event.el, event.url)}`

  return `set ${elementText(event.el, event.url)} to "${event.value ?? ""}"`
}

/** A recording as the text the model reads: the task, the pages, then numbered steps. */
export function formatRecording(task: string, recording: TeachRecording): string {
  const events = recording.events.slice(-EVENTS_SHOWN)
  const dropped = recording.events.length - events.length

  const pages = recording.pages.map(
    (page) => `- ${safePageUrl(page.url)}${page.title ? ` (${page.title})` : ""}`,
  )

  const steps = events.map((event, index) => `${index + 1}. ${eventLine(event)}`)

  const note =
    events.length === 0
      ? "No clicks or typing were captured (the site may block page scripts). Use the pages and ask the user for the steps."
      : null

  return [
    `The user showed you: ${task}`,
    "",
    "Pages, in order:",
    ...(pages.length > 0 ? pages : ["- (none recorded)"]),
    "",
    "What they did:",
    ...(dropped > 0 ? [`(the first ${dropped} steps were left out)`] : []),
    ...(steps.length > 0 ? steps : ["(nothing)"]),
    ...(note ? ["", note] : []),
    "",
    "Typed and selected values are hidden. Now write the task down with skill_save: numbered steps with the URLs, where each control is, what to type or pick as inputs, and how to check it worked. Ask the user about any step that is unclear without asking for secrets.",
  ].join("\n")
}
