import { expect, test } from "bun:test"

import { page } from "./page"

test("server handoff pages keep compact type, visible focus and native text selection", async () => {
  const response = page(
    "Signed in",
    '<h1>Signed in</h1><a class="button" href="vex://signed-in">Open Vex</a>',
  )
  const html = await response.text()

  expect(html).toContain("font-size: 1.25rem")
  expect(html).toContain(
    ":is(a, button):focus-visible { outline: 2px solid var(--fg); outline-offset: 1px; }",
  )
  expect(html).toContain("input:focus-visible")
  expect(html).toContain("::selection")
  expect(html).toContain("@media (max-width: 639px) { input { font-size: 16px; } }")
  expect(html).not.toContain("user-select: none")
  expect(html).not.toContain("transform:")
})

test("presentation preserves status, response protections and escaped return navigation", async () => {
  const response = page(
    "Sign-in & return",
    "<h1>Return</h1>",
    400,
    "vex://signed-in?ticket=a&handoff=b",
  )
  const html = await response.text()

  expect(response.status).toBe(400)
  expect(response.headers.get("Cache-Control")).toBe("no-store")
  expect(response.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  )
  expect(response.headers.get("X-Frame-Options")).toBe("DENY")
  expect(html).toContain("Sign-in &#38; return · Vex")
  expect(html).toContain('content="0;url=vex://signed-in?ticket=a&#38;handoff=b"')
})
