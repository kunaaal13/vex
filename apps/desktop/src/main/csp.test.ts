import { expect, test } from "bun:test"

import { pageCsp } from "./csp"

test("pageCsp allows Kriya's sockets and keeps eval out of the packaged page", () => {
  const csp = pageCsp({ apiOrigin: "https://kriya.example", dev: false })

  expect(csp).toContain("connect-src 'self' wss://kriya.example")
  expect(csp).not.toContain("'unsafe-eval'")
  expect(csp).toContain("object-src 'none'")
})

test("pageCsp uses ws for a local http API and opens up for the dev server", () => {
  const csp = pageCsp({ apiOrigin: "http://localhost:3000", dev: true })

  expect(csp).toContain("ws://localhost:3000")
  expect(csp).toContain("'unsafe-eval'")
})
