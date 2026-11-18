import { expect, test } from "bun:test"

import { clickRoute } from "./click"

/** A page that answers its click with `matched`, the boolean the page's own script resolves. */
const page = (matched: boolean) => ({
  executeJavaScript: async (_source: string) => matched,
})

test("a click that matched no control fails the capture by the name it looked for", async () => {
  expect(await clickRoute(page(false), "Settings")).toBe('no control named "Settings"')
})

test("a click that matched its control records no failure", async () => {
  expect(await clickRoute(page(true), "Settings")).toBeNull()
})
