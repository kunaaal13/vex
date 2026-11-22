import { expect, test } from "bun:test"

import { unreachablePageHtml, unreachablePageUrl } from "./unreachable-page"
import { PAGE_ORIGIN } from "./urls"

test("window recovery keeps a real retry, selectable details and visible keyboard focus without motion", () => {
  const html = unreachablePageHtml({ detail: "Check your connection and try again." })

  expect(html).toContain(`href="${PAGE_ORIGIN}/"`)
  expect(html).toContain("a:focus-visible{outline:2px solid var(--foreground);outline-offset:1px}")
  expect(html).toContain("font-size:1.25rem")
  expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"')
  expect(html).not.toContain("user-select:none")
  expect(html).not.toContain("transform:")
})

test("window recovery still escapes outside detail text and encodes the data document", () => {
  const detail = "<script>outside & content</script>"
  const html = unreachablePageHtml({ detail })

  expect(html).toContain("&lt;script&gt;outside &amp; content&lt;/script&gt;")
  expect(html).not.toContain(detail)
  expect(decodeURIComponent(unreachablePageUrl({ detail }).split(",")[1] ?? "")).toBe(html)
})
