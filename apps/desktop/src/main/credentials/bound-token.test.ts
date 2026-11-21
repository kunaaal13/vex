import { expect, test } from "bun:test"

import { decodeBoundToken, encodeBoundToken, tokenFor, webOrigin } from "./bound-token"

const production = "https://app.tryvex.cc"

test("a saved token round-trips with its origin", () => {
  const bound = { origin: production, token: "t1" }

  expect(decodeBoundToken(encodeBoundToken(bound), "https://other.example")).toEqual(bound)
})

test("a token saved before binding belongs to the default origin", () => {
  expect(decodeBoundToken("bare-token", production)).toEqual({
    origin: production,
    token: "bare-token",
  })
  expect(decodeBoundToken("", production)).toBeNull()
  expect(decodeBoundToken("{not json", production)).toBeNull()
})

test("a token is sent only to the origin that issued it, sockets included", () => {
  const bound = { origin: production, token: "t1" }

  expect(tokenFor(bound, `${production}/api/me`)).toBe("t1")
  expect(tokenFor(bound, "wss://app.tryvex.cc/agents/x")).toBe("t1")
  expect(tokenFor(bound, "https://evil.example/api/me")).toBeNull()
  expect(tokenFor(bound, "http://app.tryvex.cc/api/me")).toBeNull()
  expect(tokenFor(bound, "https://app.tryvex.cc:8443/api")).toBeNull()
  expect(tokenFor(null, `${production}/api/me`)).toBeNull()
})

test("webOrigin maps sockets to their page origin and refuses other schemes", () => {
  expect(webOrigin("ws://localhost:3000/agents")).toBe("http://localhost:3000")
  expect(webOrigin("file:///etc/passwd")).toBeNull()
  expect(webOrigin("nope")).toBeNull()
})
