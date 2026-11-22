import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

/** Every screen that puts its own bar under the title bar: the chat and a room. */
const BARS = ["pages/chat/ui/chat-header.tsx", "pages/rooms/ui/room-page.tsx"]

describe("app bar", () => {
  test("both bars move with the sidebar instead of snapping", () => {
    // The stylesheet re-pads a collapsed sidebar's bar, and the sidebar slides its width over
    // `duration-[240ms]` on the same curve. A bar without the padding transition snaps
    // sideways in one frame while the pane beside it slides, so the transition stays on the bar:
    // the padding comes from the shell, and a bar that leaves first paint to a transition would
    // animate its own arrival. The bar pads over 250ms, one frame longer than the slide.
    const stylesheet = readFileSync(new URL("../styles/index.css", import.meta.url), "utf8")

    // The selector is the rule. A `padding-left: 52px` anywhere in the sheet with the bar no
    // longer under it pads some other element and leaves the bar snapping, which the substring
    // alone cannot tell apart.
    const collapsed =
      /\[data-slot="sidebar-wrapper"\]:has\(\[data-slot="sidebar"\]\[data-state="collapsed"\]\)\s*\[data-app-bar\]\s*\{\s*padding-left:\s*52px;/u

    expect(`the collapsed rule pads the bar ${collapsed.test(stylesheet)}`).toBe(
      "the collapsed rule pads the bar true",
    )

    for (const file of BARS) {
      const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")
      const bar = source.match(/data-app-bar[\s\S]{0,200}?className="([^"]*)"/)?.[1] ?? ""

      for (const utility of [
        "transition-[padding]",
        "duration-250",
        "ease-[cubic-bezier(0.32,0.72,0,1)]",
      ]) {
        expect(`${file} ${utility} ${bar.includes(utility)}`).toBe(`${file} ${utility} true`)
      }
    }
  })

  test("the room bar only animates padding when motion is allowed", () => {
    const source = readFileSync(
      new URL("../../pages/rooms/ui/room-page.tsx", import.meta.url),
      "utf8",
    )
    const bar = source.match(/data-app-bar[\s\S]{0,200}?className="([^"]*)"/)?.[1] ?? ""

    expect(bar.split(" ")).toContain("motion-safe:transition-[padding]")
    expect(bar.split(" ")).toContain("motion-safe:duration-250")
    expect(bar.split(" ")).not.toContain("transition-[padding]")
  })
})
