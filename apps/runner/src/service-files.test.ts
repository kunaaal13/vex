import { describe, expect, test } from "bun:test"

import {
  launchdArgsRoot,
  launchdPlist,
  servicePath,
  systemdQuote,
  systemdUnit,
  systemdUnitRoot,
  systemdUnquote,
  xml,
} from "./service-files"

const command = [
  "/opt/bun",
  "--no-env-file",
  "/app/main.ts",
  "--root",
  "/Users/a b/work%1",
] as const

describe("systemd quoting", () => {
  test.each(["plain", 'a "quoted" word', "back\\slash", "100%", "two\nlines\r", ""])(
    "round-trips %p",
    (text) => {
      expect(systemdUnquote(systemdQuote(text).slice(1, -1))).toBe(text)
    },
  )

  test("doubles systemd's % specifier", () => {
    expect(systemdQuote("50%")).toBe('"50%%"')
  })
})

test("a systemd unit runs the runner with its root, which reads back out", () => {
  const unit = systemdUnit({ command, path: "/usr/bin:.:bin:/bin", bun: "/opt/bun" })

  expect(unit).toContain('ExecStart=":/opt/bun" "--no-env-file"')
  expect(unit).toContain('Environment="PATH=/usr/bin:/bin"')
  expect(unit).toContain("RestartPreventExitStatus=77")
  expect(systemdUnitRoot(unit)).toBe("/Users/a b/work%1")
  expect(systemdUnitRoot("[Service]\nExecStart=/bin/true\n")).toBeNull()
})

test("a launchd agent keeps only absolute PATH entries and escapes XML", () => {
  const plist = launchdPlist({
    command: ["/opt/bun", "--root", "/w/<a&b>"],
    path: "/opt/homebrew/bin:.:node_modules/.bin:/usr/bin",
    bun: "/opt/bun",
    workingDirectory: "/app",
    logFile: "/Users/a/.vex/runner.log",
  })

  expect(plist).toContain("<string>/opt/homebrew/bin:/usr/bin</string>")
  expect(plist).toContain("<string>/w/&lt;a&amp;b&gt;</string>")
  expect(plist).toContain("<string>--launchd</string>")
  expect(plist).toContain("<string>/Users/a/.vex/runner.log</string>")
})

test("servicePath falls back to the system folders", () => {
  expect(servicePath(undefined, ":")).toBe("/usr/bin:/bin")
  expect(servicePath("rel:/abs", ":")).toBe("/abs")
})

test("xml escapes markup and quotes", () => {
  expect(xml(`<a href="x">&</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;")
})

test("launchdArgsRoot reads the argument after --root", () => {
  expect(launchdArgsRoot(["/bun", "main.ts", "--root", "/w", "--launchd"])).toBe("/w")
  expect(launchdArgsRoot(["/bun", "--root"])).toBeNull()
  expect(launchdArgsRoot("nope")).toBeNull()
})
