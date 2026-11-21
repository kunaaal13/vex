import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

/** Every screen that puts its own bar under the title bar: the chat and a room. */
const BARS = ["pages/chat/ui/chat-header.tsx", "pages/rooms/ui/room-page.tsx"]

describe("app bar", () => {
  test("both bars snap to their padding with the sidebar instead of animating it", () => {
    // The stylesheet re-pads a collapsed sidebar's bar. The bar takes the new padding in one
    // frame, like the sidebar gap beside it: animating padding re-lays out the header every
    // frame and drifted from the sidebar's own timing, so no bar carries a padding transition.
    const stylesheet = readFileSync(new URL("../styles/index.css", import.meta.url), "utf8")

    // The selector is the rule. A `padding-left: 52px` anywhere in the sheet with the bar no
    // longer under it pads some other element, which the substring alone cannot tell apart.
    const collapsed =
      /\[data-slot="sidebar-wrapper"\]:has\(\[data-slot="sidebar"\]\[data-state="collapsed"\]\)\s*\[data-app-bar\]\s*\{\s*padding-left:\s*52px;/u

    expect(`the collapsed rule pads the bar ${collapsed.test(stylesheet)}`).toBe(
      "the collapsed rule pads the bar true",
    )

    for (const file of BARS) {
      const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")
      const bar = source.match(/data-app-bar[\s\S]{0,200}?className="([^"]*)"/)?.[1] ?? ""
      const animated = /transition-(\[[^\]]*padding|all\b)/u.test(bar)

      expect(`${file} has its bar ${bar.length > 0}`).toBe(`${file} has its bar true`)
      expect(`${file} animates padding ${animated}`).toBe(`${file} animates padding false`)
    }
  })
})
