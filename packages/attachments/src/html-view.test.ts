import { describe, expect, test } from "bun:test"

import { previewReport } from "./html-view"

const layout = (width: number, height = 240) => ({
  width,
  height,
  overflows: false,
  blankCanvases: 0,
})

describe("previewReport", () => {
  test("a clean view is ready to show", () => {
    const report = previewReport({ layouts: [layout(360, 300), layout(728)], console: [] })

    expect(report).toBe(
      "It is 300 px tall at 360 px wide, 240 px tall at 728 px wide. No problems found. Show it with render_html, passing the same HTML.",
    )
  })

  test("lists each problem with what to fix", () => {
    const report = previewReport({
      layouts: [{ width: 360, height: 0, overflows: true, blankCanvases: 2 }],
      console: [
        { level: "error", text: "Uncaught ReferenceError: x is not defined" },
        { level: "info", text: "drawn" },
      ],
    })

    expect(report).toContain("4 problem(s) to fix")
    expect(report).toContain("shows nothing")
    expect(report).toContain("scrolls sideways")
    expect(report).toContain("2 chart canvas(es) drew nothing")
    expect(report).toContain("- Console error: Uncaught ReferenceError")
    expect(report).not.toContain("drawn")
  })
})
