import { describe, expect, test } from "bun:test"

import { VEX_WORDMARK_PATH } from "./vex-wordmark"

/**
 * The wordmark is shipped as path data rather than set as type, so nothing at runtime can tell a
 * good copy from a broken one: a truncated `d` still parses, and SVG just draws less of the logo.
 * These are the checks that catch it.
 */
describe("Vex wordmark", () => {
  test("is the whole traced outline, not a fragment", () => {
    expect(VEX_WORDMARK_PATH.length).toBe(37_799)
  })

  test("keeps the spaces between coordinate pairs", () => {
    // The path is stored as many chunks joined with `+`. Chunking on whitespace, or letting the
    // chunks sit on separate lines without `+`, silently welds numbers together ("274702.50")
    // and the outline collapses. These pairs straddle chunk boundaries in the reference.
    expect(VEX_WORDMARK_PATH).toContain("274 702.50")
    expect(VEX_WORDMARK_PATH).toContain("752 248Q752")
    expect(VEX_WORDMARK_PATH).not.toContain("274702")
  })

  test("starts at the first letter and closes the last", () => {
    expect(VEX_WORDMARK_PATH.startsWith("M752 248L752 299")).toBe(true)
    expect(VEX_WORDMARK_PATH.endsWith("L2351 0Z")).toBe(true)
  })

  test("is well-formed: only the commands the trace uses", () => {
    // The wordmark is drawn dot by dot, so it is many subpaths, one `M` per dot. A stray character
    // would make the browser drop everything after it.
    expect(VEX_WORDMARK_PATH.match(/[A-Za-z]/g)?.every((c) => "MLQZ".includes(c))).toBe(true)
    expect(VEX_WORDMARK_PATH.match(/M/g)?.length).toBeGreaterThan(100)
  })
})
