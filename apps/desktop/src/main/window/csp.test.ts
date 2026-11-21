import { expect, test } from "bun:test"

import { pageCsp } from "./csp"

test("pageCsp allows Vex's sockets and keeps eval out of the packaged page", () => {
  const csp = pageCsp({ apiOrigin: "https://kriya.example", devServer: null })

  expect(csp).toContain("connect-src 'self' wss://kriya.example")
  expect(csp).not.toContain("'unsafe-eval'")
  expect(csp).not.toContain("ws://localhost")
  expect(csp).toContain("object-src 'none'")
})

test("pageCsp uses ws for a local http API and opens up for the dev server's own port", () => {
  const csp = pageCsp({ apiOrigin: "http://localhost:3000", devServer: "http://localhost:5199" })

  expect(csp).toContain("ws://localhost:3000")
  expect(csp).toContain("'unsafe-eval'")
  expect(csp).toContain("ws://localhost:5199 http://localhost:5199")
  expect(csp).not.toContain("5173")
})

test("pageCsp keeps images to the app's own, data and blob, like the Worker's policy", () => {
  const csp = pageCsp({ apiOrigin: "https://kriya.example", devServer: null })

  expect(csp).toContain("img-src 'self' data: blob:;")
  expect(csp).not.toMatch(/img-src[^;]*https:/)
})
