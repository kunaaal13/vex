import { clickByText, pressKeys } from "./measure"

/** The page a capture drives, as far as its click is concerned. */
export interface ClickablePage {
  executeJavaScript: (source: string) => Promise<unknown>
}

/**
 * Runs a route's click in the page and names the miss when no control matched it. A capture that
 * ignores the answer photographs the screen before the click and passes every layout check.
 */
export async function clickRoute(page: ClickablePage, label: string): Promise<string | null> {
  const matched = await page.executeJavaScript(clickByText(label))

  return matched === true ? null : `no control named "${label}"`
}

/**
 * Presses a route's shortcut in the page and names the miss when no handler took it, for overlays
 * that only the keyboard opens at every viewport (the command palette).
 */
export async function pressRoute(page: ClickablePage, combo: string): Promise<string | null> {
  const handled = await page.executeJavaScript(pressKeys(combo))

  return handled === true ? null : `no handler took "${combo}"`
}
