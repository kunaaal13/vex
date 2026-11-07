import { type Browser, launch, type Page } from "@cloudflare/puppeteer"

import { checkUrl, COLLECT_PAGE, formatSnapshot, PageData } from "./page-snapshot"

/** A tab idle this long closes, freeing its Browser Rendering session. */
const IDLE_MS = 5 * 60_000

/** How long a page may take to load before the snapshot is taken anyway. */
const LOAD_MS = 20_000

/** The Browser Rendering binding (`env.BROWSER`), as far as this file uses it. */
export interface BrowserBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

interface Tab {
  browser: Browser
  page: Page
  timer: ReturnType<typeof setTimeout>
}

/**
 * Browser tabs for one bot, one per chat (`key`), over the Browser Rendering binding. Lives in
 * the BotAgent's memory: a restart closes every tab, and the next `open` starts fresh.
 */
export class BrowserTabs {
  private readonly tabs = new Map<string, Tab>()

  constructor(private readonly binding: BrowserBinding) {}

  /** Opens `url` in the chat's tab (starting a browser if needed) and returns the snapshot. */
  async open(key: string, rawUrl: string): Promise<string> {
    const checked = checkUrl(rawUrl)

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

    return { image, url: tab.page.url(), title: await tab.page.title() }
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

  /** Closes the chat's tab and its browser session. */
  async close(key: string): Promise<void> {
    const tab = this.tabs.get(key)

    if (!tab) return

    clearTimeout(tab.timer)
    this.tabs.delete(key)
    await tab.browser.close().catch(() => undefined)
  }

  private async tab(key: string): Promise<Tab> {
    const current = this.tabs.get(key)

    if (current?.browser.connected) {
      this.keepAlive(key, current)

      return current
    }

    if (current) await this.close(key)

    // puppeteer types the binding as `typeof fetch`, which under Bun's types also has `preconnect`.
    const worker = {
      fetch: Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) => this.binding.fetch(input, init),
        { preconnect: () => undefined },
      ),
    }
    const browser = await launch(worker, { keep_alive: IDLE_MS })
    const page = await browser.newPage()
    const tab: Tab = { browser, page, timer: setTimeout(() => undefined, 0) }

    await page.setViewport({ width: 1280, height: 900 })
    this.tabs.set(key, tab)
    this.keepAlive(key, tab)

    return tab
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
    tab.timer = setTimeout(() => void this.close(key), IDLE_MS)
  }
}

const refSelector = (ref: number) => `[data-kb-ref="${ref}"]`

/** Gives the page a moment to react (navigate, render, fetch) without waiting forever. */
async function settle(page: Page): Promise<void> {
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => undefined)
}

async function collect(page: Page): Promise<PageData> {
  return PageData.parse(await page.evaluate(COLLECT_PAGE))
}
