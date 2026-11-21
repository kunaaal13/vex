import {
  type Browser,
  type CDPSession,
  type HandoffCompleteRequest,
  launch,
  type Page,
} from "@cloudflare/puppeteer"
import {
  type BrowserProfile,
  pickSites,
  restoreStorageScript,
  SavedCookie,
  siteOfUrl,
  sitesIn,
} from "@vex/core/browser/browser-profile"
import {
  COLLECT_PAGE,
  formatSnapshot,
  PageData,
  safePageUrl,
} from "@vex/core/browser/page-snapshot"
import {
  MAX_TEACH_EVENTS,
  parseTeachEvent,
  RECORDER,
  TEACH_BINDING,
  type TeachEvent,
  type TeachRecording,
} from "@vex/core/browser/teach-recorder"
import { z } from "zod"

import { handoffDeadline } from "./handoff-deadline"
import { checkUrl } from "./page-url"

/** A tab idle this long closes, freeing its Browser Rendering session. */
const IDLE_MS = 5 * 60_000

/** How long a page may take to load before the snapshot is taken anyway. */
const LOAD_MS = 20_000

/** The Browser Rendering binding (`env.BROWSER`), as far as this file uses it. */
export interface BrowserBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

/** How long a Live View link may wait before it is opened; once open, it lasts as long as the tab. */
const LIVE_VIEW_MS = 5 * 60_000
/** Give the native completion event a short grace period before retiring an uncertain tab. */
const HANDOFF_END_GRACE_MS = 5_000

/** One frame of a tab's screen; null when the tab closed. */
export type ScreenFrame = { frame: string; url: string } | null

/** How a handoff ended: the user finished, or gave up, timed out or lost the tab (`reason`). */
export type HandoffResult = { success: true } | { success: false; reason: string }

/** Work bound to one native handoff and its exact tab, never to a replacement. */
export interface BrowserHandoff {
  result: Promise<HandoffResult | "unsupported">
  finish(success: boolean): void
  isCurrent(): boolean
}

interface Recording {
  events: TeachEvent[]
  /** Navigation history index of the page the recording started on. */
  fromIndex: number
  /** The `evaluateOnNewDocument` script, removed when the recording stops. */
  scriptId: string
  exposed: boolean
}

/** Where saved sign-ins come from and go back to (the user's hub, for one bot). */
export interface ProfileStore {
  /** The saved sign-ins this bot may use, or null. */
  load(): Promise<BrowserProfile | null>
  /** The tab's current state of sites it started signed in to, so rotated sessions stay fresh. */
  refresh(profile: BrowserProfile): Promise<void>
}

interface Tab {
  browser: Browser
  page: Page
  /** The tab's own CDP session: screencast, Live View and handoff. */
  cdp: CDPSession
  timer: ReturnType<typeof setTimeout> | undefined
  /** The newest screencast frame, for a viewer that arrives late. */
  last: ScreenFrame
  /** True while the user has the tab; it never closes for idleness then. */
  handedOff: boolean
  recording: Recording | null
  /** Saved sites this tab is signed in to; their sign-ins are refreshed when it closes. */
  restored: Set<string>
}

/**
 * Browser tabs for one bot, one per chat (`key`), over the Browser Rendering binding. Lives in
 * the BotAgent's memory: a restart closes every tab, and the next `open` starts fresh.
 */
export class BrowserTabs {
  private readonly tabs = new Map<string, Tab>()
  private readonly opening = new Map<string, Promise<Tab>>()

  /** `onFrame` gets every screencast frame of every tab (the Agent's screen), and null on close. */
  /** `profiles` restores saved sign-ins into each new tab and refreshes them when it closes. */
  constructor(
    private readonly binding: BrowserBinding,
    private readonly onFrame: (key: string, frame: ScreenFrame) => void = () => undefined,
    private readonly profiles: ProfileStore | null = null,
  ) {}

  /** The newest frame of the chat's tab, or null when no tab is open. */
  lastFrame(key: string): ScreenFrame {
    return this.tabs.get(key)?.last ?? null
  }

  /** Opens `url` in the chat's tab (starting a browser if needed) and returns the snapshot. */
  async open(key: string, rawUrl: string): Promise<string> {
    const checked = await checkUrl(rawUrl)

    if ("error" in checked) throw new Error(checked.error)

    const tab = await this.tab(key)

    await tab.page.goto(checked.url, { waitUntil: "domcontentloaded", timeout: LOAD_MS })
    await settle(tab.page)

    return formatSnapshot(await collect(tab.page))
  }

  /** The open tab, read again; `part` pages through long text. */
  async snapshot(key: string, part = 1): Promise<string> {
    const tab = this.existing(key)

    return formatSnapshot(await collect(tab.page), part)
  }

  /** A JPEG of the open tab, with where it was taken. */
  async screenshot(
    key: string,
    fullPage: boolean,
  ): Promise<{ image: Uint8Array; url: string; title: string }> {
    const tab = this.existing(key)
    const image = await tab.page.screenshot({ type: "jpeg", quality: 70, fullPage })

    return { image, url: safePageUrl(tab.page.url()), title: await tab.page.title() }
  }

  /** Clicks control `ref` from the last snapshot and returns the page after. */
  async click(key: string, ref: number): Promise<string> {
    const tab = this.existing(key)

    await tab.page.click(refSelector(ref)).catch(() => {
      throw new Error(`No control [${ref}] on the page now. Take a browser_snapshot and try again.`)
    })
    await settle(tab.page)

    return formatSnapshot(await collect(tab.page))
  }

  /** Replaces field `ref`'s text with `text` (then Enter when `submit`) and returns the page after. */
  async type(key: string, ref: number, text: string, submit: boolean): Promise<string> {
    const tab = this.existing(key)
    const field = await tab.page.$(refSelector(ref))

    if (!field) {
      throw new Error(`No field [${ref}] on the page now. Take a browser_snapshot and try again.`)
    }

    await field.click({ count: 3 })
    await tab.page.keyboard.press("Backspace")
    await field.type(text)

    if (submit) await tab.page.keyboard.press("Enter")

    await settle(tab.page)

    return formatSnapshot(await collect(tab.page))
  }

  /** A Live View link to the chat's tab, where the user can drive it. A credential: never log it. */
  async liveView(key: string): Promise<string> {
    const tab = this.existing(key)

    const view = await tab.cdp.send("Cloudflare.getLiveView", {
      mode: "tab",
      expiresInMs: LIVE_VIEW_MS,
    })

    return view.devtoolsFrontendUrl
  }

  /**
   * Hands the chat's tab to the user (Browser Run's handoff, which shows `instructions` and Done /
   * Failed in Live View). Resolves when they press one, `finishHandoff` is called, the timeout
   * passes or the browser goes away. The tab does not close for idleness meanwhile.
   */
  handoff(key: string, instructions: string, timeoutMs: number): BrowserHandoff {
    const tab = this.existing(key)

    if (tab.handedOff) throw new Error("The tab already has a handoff.")

    clearTimeout(tab.timer)
    tab.handedOff = true

    let resolveHandoff: ((result: HandoffResult) => void) | undefined
    const ended = new Promise<HandoffResult>((resolve) => {
      resolveHandoff = resolve
    })
    let uncertain = false
    let finishSoon: (() => void) | undefined
    let finished = false
    let settled = false
    const isCurrent = () => this.tabs.get(key) === tab && tab.browser.connected
    const onEnded = (event: unknown) => {
      const report = HandoffEnded.safeParse(event).data

      if (!report) uncertain = true

      resolveHandoff?.(
        report?.success
          ? { success: true }
          : { success: false, reason: report?.reason || "The user could not finish" },
      )
    }
    const onDisconnected = () => resolveHandoff?.({ success: false, reason: "The browser closed" })

    const run = async (): Promise<HandoffResult | "unsupported"> => {
      try {
        tab.cdp.on("Cloudflare.handoffComplete", onEnded)
        tab.browser.on("disconnected", onDisconnected)

        const started = tab.cdp.send("Cloudflare.handoff", { instructions, timeout: timeoutMs })
        const deadline = handoffDeadline<HandoffResult>({
          started,
          ended,
          deadlineMs: timeoutMs + HANDOFF_END_GRACE_MS,
          graceMs: HANDOFF_END_GRACE_MS,
          expire: () => {
            uncertain = true

            return { success: false, reason: "Live View did not close in time" }
          },
        })

        finishSoon = deadline.finishSoon

        return await deadline.result
      } catch (cause) {
        // Only a definitive unsupported method is safe for a card-only handoff.
        if (unavailableNativeHandoff(cause)) return "unsupported"

        uncertain = true

        return { success: false, reason: "Live View could not confirm that it closed" }
      } finally {
        settled = true
        tab.cdp.off("Cloudflare.handoffComplete", onEnded)
        tab.browser.off("disconnected", onDisconnected)
        tab.handedOff = false

        if (uncertain) this.discardUncertainHandoff(key, tab)
        else if (isCurrent()) this.keepAlive(key, tab)
      }
    }
    const result = run()

    return {
      result,
      isCurrent,
      finish: (success) => {
        if (settled || finished) return

        finished = true
        finishSoon?.()

        if (!isCurrent()) return

        const completion: HandoffCompleteRequest = { success }

        if (!success) completion.reason = "The user stopped in Vex"

        void tab.cdp.send("Cloudflare.handoffComplete", completion).catch(() => undefined)
      },
    }
  }

  /** A late event from an uncertain native handoff must not reach any replacement session. */
  private discardUncertainHandoff(key: string, tab: Tab): void {
    clearTimeout(tab.timer)

    try {
      if (this.tabs.get(key) === tab) {
        this.tabs.delete(key)
        this.onFrame(key, null)
      }
    } finally {
      // Unlike ordinary idle close, never persist a browser profile from an uncertain handoff.
      void tab.browser.close().catch(() => undefined)
    }
  }

  /** Starts recording and returns cleanup bound to this exact tab and recording. */
  async startRecording(
    key: string,
    signal: AbortSignal,
  ): Promise<((captureHistory: boolean) => Promise<TeachRecording>) | null> {
    signal.throwIfAborted()

    const tab = this.existing(key)

    if (tab.recording) return null

    const recording: Recording = { events: [], fromIndex: 0, scriptId: "", exposed: false }
    let tracking = true

    // Claim before the first await so simultaneous tool calls cannot share the recorder.
    tab.recording = recording

    try {
      const history = await tab.cdp.send("Page.getNavigationHistory")

      signal.throwIfAborted()
      recording.fromIndex = history.currentIndex

      await tab.page.exposeFunction(TEACH_BINDING, (json: unknown) => {
        if (!tracking || signal.aborted || tab.recording !== recording) return

        const event = parseTeachEvent(String(json))

        if (!event) return

        recording.events.push(event)

        if (recording.events.length > MAX_TEACH_EVENTS) recording.events.shift()
      })
      recording.exposed = true
      signal.throwIfAborted()
      recording.scriptId = (await tab.page.evaluateOnNewDocument(RECORDER)).identifier
      signal.throwIfAborted()
      await tab.page.evaluate(RECORDER).catch(() => undefined)
    } catch (cause) {
      tracking = false
      await this.removeRecording(tab, recording)

      throw cause
    }

    let finished: Promise<TeachRecording> | null = null

    return (captureHistory) => {
      tracking = false
      finished ??= this.finishRecording(tab, recording, captureHistory)

      return finished
    }
  }

  private async finishRecording(
    tab: Tab,
    recording: Recording,
    captureHistory: boolean,
  ): Promise<TeachRecording> {
    const history = captureHistory
      ? await tab.cdp.send("Page.getNavigationHistory").catch(() => null)
      : null

    await this.removeRecording(tab, recording)

    const entries = history?.entries.slice(recording.fromIndex, history.currentIndex + 1) ?? []

    return {
      pages: entries.map((entry) => ({ url: entry.url, title: entry.title })),
      events: recording.events,
    }
  }

  private async removeRecording(tab: Tab, recording: Recording): Promise<void> {
    if (tab.recording !== recording) return

    if (recording.scriptId)
      await tab.page.removeScriptToEvaluateOnNewDocument(recording.scriptId).catch(() => undefined)

    if (recording.exposed)
      await tab.page.removeExposedFunction(TEACH_BINDING).catch(() => undefined)

    tab.recording = null
  }

  /** Where the chat's tab is in its history, to ask later which sites were visited since. */
  async historyIndex(key: string): Promise<number> {
    const history = await this.existing(key).cdp.send("Page.getNavigationHistory")

    return history.currentIndex
  }

  /** The sites the chat's tab went through since history index `from` (redirects included). */
  async sitesSince(key: string, from: number): Promise<string[]> {
    const tab = this.existing(key)
    const history = await tab.cdp.send("Page.getNavigationHistory")
    const sites = history.entries.slice(from, history.currentIndex + 1).flatMap((entry) => {
      const site = siteOfUrl(entry.url)

      return site === null ? [] : [site]
    })

    return [...new Set(sites)]
  }

  /**
   * The chat's tab as a profile: every cookie it holds, and the open page's localStorage (other
   * origins' storage is out of reach from one page).
   */
  async capture(key: string): Promise<BrowserProfile> {
    return capture(this.existing(key))
  }

  /** Marks sites as saved for the chat's tab, so its sign-ins are refreshed when it closes. */
  trackSaved(key: string, sites: readonly string[]): void {
    const tab = this.tabs.get(key)

    for (const site of sites) tab?.restored.add(site)
  }

  /** Closes the chat's tab and its browser session, first refreshing the sign-ins it restored. */
  async close(key: string): Promise<void> {
    const tab = this.tabs.get(key)

    if (!tab) return

    clearTimeout(tab.timer)
    this.tabs.delete(key)
    this.onFrame(key, null)

    if (this.profiles && !tab.handedOff && tab.restored.size > 0 && tab.browser.connected) {
      const current = await capture(tab).catch(() => null)

      if (current)
        await this.profiles.refresh(pickSites(current, tab.restored)).catch(() => undefined)
    }

    await tab.browser.close().catch(() => undefined)
  }

  private async tab(key: string): Promise<Tab> {
    const current = this.tabs.get(key)

    if (current?.browser.connected) {
      this.keepAlive(key, current)

      return current
    }

    const pending = this.opening.get(key)

    if (pending) return pending

    const opening = this.openTab(key)

    this.opening.set(key, opening)

    try {
      return await opening
    } finally {
      this.opening.delete(key)
    }
  }

  private async openTab(key: string): Promise<Tab> {
    await this.close(key)

    // puppeteer types the binding as `typeof fetch`, which under Bun's types also has `preconnect`.
    const worker = {
      fetch: Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) => this.binding.fetch(input, init),
        { preconnect: () => undefined },
      ),
    }

    const browser = await launch(worker, { keep_alive: IDLE_MS })
    let tab: Tab

    try {
      const page = await browser.newPage()
      const cdp = await page.createCDPSession()

      await protectRequests(page)

      tab = {
        browser,
        page,
        cdp,
        timer: undefined,
        last: null,
        handedOff: false,
        recording: null,
        restored: await restore(page, cdp, this.profiles),
      }

      await page.setViewport({ width: 1280, height: 900 })
      await this.screencast(key, tab)
    } catch (cause) {
      await browser.close().catch(() => undefined)

      throw cause
    }

    this.tabs.set(key, tab)
    this.keepAlive(key, tab)

    if (tab.last) this.onFrame(key, tab.last)

    return tab
  }

  /** Streams the tab's screen: Chrome sends a JPEG whenever the page repaints. */
  private async screencast(key: string, tab: Tab): Promise<void> {
    const session = tab.cdp

    session.on("Page.screencastFrame", (event) => {
      void session
        .send("Page.screencastFrameAck", { sessionId: event.sessionId })
        .catch(() => undefined)
      tab.last = { frame: event.data, url: tab.page.url() }

      if (this.tabs.get(key) === tab) this.onFrame(key, tab.last)
    })
    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: 55,
      maxWidth: 1280,
      maxHeight: 900,
    })
  }

  private existing(key: string): Tab {
    const tab = this.tabs.get(key)

    if (!tab?.browser.connected) {
      throw new Error("No page is open in this chat. Use browser_open first.")
    }

    this.keepAlive(key, tab)

    return tab
  }

  private keepAlive(key: string, tab: Tab): void {
    clearTimeout(tab.timer)

    if (tab.handedOff) return

    tab.timer = setTimeout(() => void this.close(key), IDLE_MS)
  }
}

function unavailableNativeHandoff(cause: unknown): boolean {
  if (!(cause instanceof Error)) return false

  const original = "originalMessage" in cause ? cause.originalMessage : undefined
  const code = "code" in cause ? cause.code : undefined

  return (
    code === -32601 ||
    original === "Method not found" ||
    original === "'Cloudflare.handoff' wasn't found"
  )
}

/** Checks network requests as well as the first navigation, including redirects and frames. */
async function protectRequests(page: Page): Promise<void> {
  page.on("request", (request) => {
    void (async () => {
      const url = request.url()
      const localResource = url.startsWith("data:") || url.startsWith("blob:")
      const checked = await checkUrl(url)
      const action =
        localResource || "url" in checked ? request.continue() : request.abort("blockedbyclient")

      void action.catch(() => undefined)
    })()
  })

  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
}

/** Puts saved sign-ins into a new tab before its first page; returns the sites it restored. */
async function restore(
  page: Page,
  cdp: CDPSession,
  profiles: ProfileStore | null,
): Promise<Set<string>> {
  // A failed load only means the tab starts signed out.
  const saved = await profiles?.load().catch(() => null)

  if (!saved) return new Set()

  if (saved.cookies.length > 0) {
    const cookies = saved.cookies.map(({ expires, sameSite, ...rest }) => {
      const cookie: RestoredCookie = rest

      if (expires >= 0) cookie.expires = expires

      if (sameSite) cookie.sameSite = sameSite

      return cookie
    })

    await cdp.send("Network.setCookies", { cookies })
  }

  if (Object.keys(saved.storage).length > 0) {
    await page.evaluateOnNewDocument(restoreStorageScript(saved.storage))
  }

  return new Set(sitesIn(saved))
}

/** What a tab holds now: all its cookies, and the open page's localStorage. */
async function capture(tab: Tab): Promise<BrowserProfile> {
  const { cookies } = await tab.cdp.send("Network.getAllCookies")
  const saved = cookies.flatMap((cookie) => {
    const result = SavedCookie.safeParse(cookie)

    return result.success ? [result.data] : []
  })

  const local = LocalStorageReport.safeParse(
    await tab.page
      .evaluate(
        "JSON.stringify([location.origin, Object.fromEntries(Object.entries(localStorage))])",
      )
      .catch(() => null),
  )

  return { cookies: saved, storage: storageOf(local.data) }
}

/** The page's `[origin, localStorage]` report as profile storage; opaque origins hold none. */
function storageOf(report: LocalStorage | undefined): BrowserProfile["storage"] {
  if (!report) return {}

  const [origin, items] = report

  if (origin === "null") return {}

  return { [origin]: items }
}

const LocalStorage = z.tuple([z.string(), z.record(z.string(), z.string())])

type LocalStorage = z.infer<typeof LocalStorage>

/** The page's report as it arrives: JSON text of `[origin, localStorage]`. */
const LocalStorageReport = z
  .string()
  .transform((text, ctx) => {
    try {
      return JSON.parse(text)
    } catch {
      ctx.addIssue({ code: "custom", message: "Not JSON" })

      return z.NEVER
    }
  })
  .pipe(LocalStorage)

/**
 * Browser Run's `Cloudflare.handoffComplete` event: how the user ended the handoff, and why when
 * it failed. A field of the wrong type reads as missing.
 */
const HandoffEnded = z.object({
  success: z.boolean().optional().catch(undefined),
  reason: z.string().optional().catch(undefined),
})

/** A saved cookie as `Network.setCookies` takes it: a session cookie has no `expires`. */
type RestoredCookie = Omit<SavedCookie, "expires" | "sameSite"> & {
  expires?: number
  sameSite?: NonNullable<SavedCookie["sameSite"]>
}

const refSelector = (ref: number) => `[data-kb-ref="${ref}"]`

/** Gives the page a moment to react (navigate, render, fetch) without waiting forever. */
async function settle(page: Page): Promise<void> {
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => undefined)
}

async function collect(page: Page): Promise<PageData> {
  return PageData.parse(await page.evaluate(COLLECT_PAGE))
}
