import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

/** Every screen that puts its own bar under the title bar: the chat and a room. */
const BARS = ["pages/chat/ui/chat-page.tsx", "pages/rooms/ui/room-page.tsx"]

describe("app bar", () => {
  test("both bars move with the sidebar instead of snapping", () => {
    // The stylesheet re-pads a collapsed sidebar's bar and the sidebar slides its width over 240ms
    // on the same curve. A bar without the padding transition snaps 40px sideways in one frame
    // while the pane beside it slides, so the transition stays on the bar: the padding comes from
    // the shell, and a bar that leaves first paint to a transition would animate its own arrival.
    const stylesheet = readFileSync(new URL("../styles/index.css", import.meta.url), "utf8")

    expect(stylesheet).toContain("padding-left: 52px")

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
})
