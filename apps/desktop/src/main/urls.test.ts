import { expect, test } from "bun:test"

import { deepLinkPath, isPageUrl, isSafeExternalUrl, resolveAppUrl } from "./urls"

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

test("isPageUrl matches only the app's own pages", () => {
  expect(isPageUrl("app://kriyabot/settings")).toBe(true)
  expect(isPageUrl("app://kriyabot.evil/")).toBe(false)
  expect(isPageUrl("https://kriyabot/")).toBe(false)
  expect(isPageUrl("not a url")).toBe(false)
})

test("isSafeExternalUrl allows only web and mail links", () => {
  expect(isSafeExternalUrl("https://github.com")).toBe(true)
  expect(isSafeExternalUrl("mailto:a@b.c")).toBe(true)
  expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false)
  expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false)
})

test("deepLinkPath opens sign-up for invites, MCP settings after a sign-in, and ignores the rest", () => {
  expect(deepLinkPath("kriyabot://invite/abc123")).toBe("/sign-up?invite=abc123")
  expect(deepLinkPath("kriyabot://settings/mcp")).toBe("/settings/mcp")
  expect(deepLinkPath("kriyabot://settings/runners")).toBeNull()
  expect(deepLinkPath("kriyabot://invite/a/b")).toBeNull()
  expect(deepLinkPath("kriyabot://settings")).toBeNull()
  expect(deepLinkPath("https://invite/abc123")).toBeNull()
})

test("deepLinkPath finishes a Google sign-in with its token or its reason", () => {
  expect(deepLinkPath("kriyabot://signed-in?token=abcdefghijklmnop1234")).toBe(
    "/sign-in?ott=abcdefghijklmnop1234",
  )
  expect(deepLinkPath("kriyabot://signed-in?error=no-account")).toBe("/sign-in?google=no-account")
  expect(deepLinkPath("kriyabot://signed-in?token=short")).toBeNull()
  expect(deepLinkPath("kriyabot://signed-in?error=<script>")).toBeNull()
  expect(deepLinkPath("kriyabot://signed-in")).toBeNull()
})
