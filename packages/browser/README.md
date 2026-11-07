# @kriyabot/browser

The bots' browser: a real tab per chat on Cloudflare Browser Rendering (`env.BROWSER`), driven with `@cloudflare/puppeteer`. Design: `docs/architecture.md` §7 Browser.

| Import                              | Contents                                                                                                                                                                                                     | Kind      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@kriyabot/browser/browser-catalog` | `BROWSER_TOOLS` (`browser_open`, `browser_snapshot`, `browser_screenshot`: read; `browser_click`, `browser_type`: write), `isBrowserTool(name)`, `BROWSER_ACTION_CLASS`                                      | data      |
| `@kriyabot/browser/page-snapshot`   | `COLLECT_PAGE` (in-page script numbering controls `data-kb-ref`), `PageData`, `formatSnapshot(page, part)`, `checkUrl(raw)` (public http/https only), `PART_CHARS`, `MAX_CONTROLS`                           | pure      |
| `@kriyabot/browser/browser-tabs`    | `BrowserTabs` (`open`, `snapshot`, `screenshot`, `click`, `type`, `close`, `lastFrame`; one tab per key, closed after 5 idle minutes; `onFrame` gets each screencast frame), `ScreenFrame`, `BrowserBinding` | effectful |
