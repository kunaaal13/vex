import { expect, test } from "bun:test"

import { isAppUrl, isSafeExternalUrl, resolveAppUrl } from "./urls"

test("resolveAppUrl prefers --url, then the env, then the baked URL, and keeps only the origin", () => {
  const argv = ["electron", ".", "--url", "https://a.example/inbox"]

  expect(resolveAppUrl({ argv, env: "https://b.example", baked: undefined })).toBe(
    "https://a.example",
  )
  expect(resolveAppUrl({ argv: [], env: "https://b.example/", baked: "https://c.example" })).toBe(
    "https://b.example",
  )
  expect(resolveAppUrl({ argv: [], env: undefined, baked: undefined })).toBe(
    "http://localhost:3000",
  )
})

test("isAppUrl matches the origin exactly", () => {
  expect(isAppUrl("https://k.example/settings", "https://k.example")).toBe(true)
  expect(isAppUrl("https://k.example.evil.com/", "https://k.example")).toBe(false)
  expect(isAppUrl("not a url", "https://k.example")).toBe(false)
})

test("isSafeExternalUrl allows only web and mail links", () => {
  expect(isSafeExternalUrl("https://github.com")).toBe(true)
  expect(isSafeExternalUrl("mailto:a@b.c")).toBe(true)
  expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false)
  expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false)
})
