import { expect, test } from "bun:test"

import {
  deepLinkPath,
  isPageHost,
  isPageUrl,
  isSafeExternalUrl,
  resolveAppUrl,
  resolveDevServerUrl,
  devServerUrl,
} from "./urls"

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
  expect(isPageUrl("app://vex/settings")).toBe(true)
  expect(isPageUrl("app://vex.evil/")).toBe(false)
  expect(isPageUrl("https://vex/")).toBe(false)
  expect(isPageUrl("not a url")).toBe(false)
  // The pre-rename origin is served for the storage carry-over only, never as a page: treating
  // it as one would keep a second fully privileged origin alive.
  expect(isPageUrl("app://kriyabot/settings")).toBe(false)
  expect(isPageHost("kriyabot")).toBe(true)
})

test("both link schemes open the app, the new one first", () => {
  expect(deepLinkPath("vex://settings/mcp")).toBe("/settings/mcp")
  // Links already sent use the old scheme and must still work.
  expect(deepLinkPath("kriyabot://settings/mcp")).toBe("/settings/mcp")
  expect(deepLinkPath("https://vex/settings/mcp")).toBeNull()
})

test("isSafeExternalUrl allows only web and mail links", () => {
  expect(isSafeExternalUrl("https://github.com")).toBe(true)
  expect(isSafeExternalUrl("mailto:a@b.c")).toBe(true)
  expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false)
  expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false)
})

test("deepLinkPath opens MCP settings after a sign-in and ignores the rest", () => {
  expect(deepLinkPath("kriyabot://settings/mcp")).toBe("/settings/mcp")
  expect(deepLinkPath("kriyabot://settings/runners")).toBeNull()
  expect(deepLinkPath("kriyabot://settings")).toBeNull()
  expect(deepLinkPath("kriyabot://invite/abc123")).toBeNull()
})

test("deepLinkPath finishes a browser sign-in only with its ticket and handoff", () => {
  const ticket = "a".repeat(32)
  const handoff = "b".repeat(32)

  expect(deepLinkPath(`kriyabot://signed-in?ticket=${ticket}&handoff=${handoff}`)).toBe(
    `/sign-in?ticket=${ticket}&handoff=${handoff}`,
  )
  expect(deepLinkPath("kriyabot://signed-in?error=no-account")).toBeNull()
  expect(deepLinkPath(`kriyabot://signed-in?ticket=${ticket}`)).toBeNull()
  expect(deepLinkPath(`kriyabot://signed-in?handoff=${handoff}`)).toBeNull()
  expect(deepLinkPath("kriyabot://signed-in?ticket=short&handoff=short")).toBeNull()
  expect(deepLinkPath("kriyabot://signed-in?error=<script>")).toBeNull()
  expect(deepLinkPath("kriyabot://signed-in")).toBeNull()
})

test("resolveDevServerUrl keeps only a loopback http origin with an explicit port", () => {
  expect(resolveDevServerUrl("http://localhost:5174/")).toBe("http://localhost:5174")
  expect(resolveDevServerUrl("http://127.0.0.1:5174")).toBe("http://127.0.0.1:5174")
  expect(resolveDevServerUrl("http://[::1]:5174")).toBe("http://[::1]:5174")
  // A port is what makes it a dev server rather than a default site.
  expect(resolveDevServerUrl("http://localhost/")).toBe(null)
  // A host that is not this machine would be given the app's own origin and its API.
  expect(resolveDevServerUrl("http://evil.example:5174")).toBe(null)
  expect(resolveDevServerUrl("https://localhost:5174")).toBe(null)
  expect(resolveDevServerUrl("http://user:pass@localhost:5174")).toBe(null)
  expect(resolveDevServerUrl("file:///etc/passwd")).toBe(null)
  expect(resolveDevServerUrl("not a url")).toBe(null)
  expect(resolveDevServerUrl(undefined)).toBe(null)
})

test("devServerUrl keeps a request on the dev server's own origin", () => {
  expect(devServerUrl("http://127.0.0.1:5174", "/@vite/client", "")).toBe(
    "http://127.0.0.1:5174/@vite/client",
  )
  expect(devServerUrl("http://127.0.0.1:5174", "/settings/mcp", "?tab=servers")).toBe(
    "http://127.0.0.1:5174/settings/mcp?tab=servers",
  )
  // Resolved against the base, a path like this would name another host and take the request there.
  expect(devServerUrl("http://127.0.0.1:5174", "//evil.example/x", "")).toBe(
    "http://127.0.0.1:5174//evil.example/x",
  )
})

test("a packaged app takes a --url or env override only over https", () => {
  const baked = "https://app.tryvex.cc"

  expect(
    resolveAppUrl({
      argv: ["--url", "http://evil.example"],
      env: undefined,
      baked,
      packaged: true,
    }),
  ).toBe(baked)
  expect(resolveAppUrl({ argv: [], env: "http://localhost:3000", baked, packaged: true })).toBe(
    baked,
  )
  expect(
    resolveAppUrl({
      argv: ["--url", "https://staging.example/x"],
      env: undefined,
      baked,
      packaged: true,
    }),
  ).toBe("https://staging.example")
  // A development build still talks to a local server over http.
  expect(resolveAppUrl({ argv: ["--url", "http://localhost:8787"], env: undefined, baked })).toBe(
    "http://localhost:8787",
  )
})
