import { afterEach, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

import { chooseColors } from "./theme"
import { DEFAULT_THEME_COLORS } from "./theme-tokens"

const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")

afterEach(() => {
  document.documentElement.removeAttribute("style")
  window.localStorage.clear()
  Object.defineProperty(
    globalThis,
    "localStorage",
    storageDescriptor ?? { configurable: true, value: undefined },
  )
})

test("boot ignores old cached tokens and uses the new cache", () => {
  const source = readFileSync(new URL("../../public/theme-boot.js", import.meta.url), "utf8")
  const values = new Map([
    ["vex-theme", "light"],
    ["vex-theme-variables", JSON.stringify({ light: { "--link": "red" } })],
    ["vex-theme-variables-v2", JSON.stringify({ light: { "--link": "red" } })],
  ])
  const painted = new Map<string, string>()
  const context = {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
    document: {
      documentElement: {
        classList: { add: () => undefined },
        style: { setProperty: (name: string, value: string) => painted.set(name, value) },
      },
    },
    window: { matchMedia: () => ({ matches: false }) },
  }

  runInNewContext(source, context)
  expect(painted.has("--link")).toBe(false)

  // A set from an older token build is not painted, and is cleared so it cannot be.
  values.set("vex-theme-variables-v3", JSON.stringify({ light: { "--background": "#123456" } }))
  runInNewContext(source, context)
  expect(painted.has("--background")).toBe(false)
  expect(values.has("vex-theme-variables-v3")).toBe(false)

  values.set("vex-theme-variables-v4", JSON.stringify({ light: { "--background": "#123456" } }))
  runInNewContext(source, context)
  expect(painted.get("--background")).toBe("#123456")
})

test("runtime clears old boot tokens, keeps unrelated inline styles and refreshes the cache", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: window.localStorage,
  })

  const style = document.documentElement.style

  // Another hook may have applied a theme before old cached styles are encountered.
  chooseColors(DEFAULT_THEME_COLORS)
  style.setProperty("--link", "red")
  style.setProperty("--info", "red")
  style.setProperty("--info-foreground", "red")
  style.setProperty("--background", "red")
  style.setProperty("--unrelated", "kept")
  chooseColors(DEFAULT_THEME_COLORS)

  expect(style.getPropertyValue("--link")).toBe("")
  expect(style.getPropertyValue("--info")).toBe("")
  expect(style.getPropertyValue("--info-foreground")).toBe("")
  expect(style.getPropertyValue("--background")).toBe("")
  expect(style.getPropertyValue("--unrelated")).toBe("kept")
  expect(JSON.parse(window.localStorage.getItem("vex-theme-variables-v4") ?? "null")).toEqual({
    light: null,
    dark: null,
  })
})
