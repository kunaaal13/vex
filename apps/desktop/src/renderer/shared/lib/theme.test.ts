import { afterEach, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

import { chooseColors, chooseTheme } from "./theme"
import { DEFAULT_THEME_COLORS, themeVariables, type ThemeColors } from "./theme-tokens"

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

  values.set("vex-theme-variables-v4", JSON.stringify({ light: { "--primary": "red" } }))
  runInNewContext(source, context)
  expect(painted.has("--primary")).toBe(false)
  expect(values.has("vex-theme-variables-v4")).toBe(false)

  values.set("vex-theme-variables-v5", JSON.stringify({ light: { "--background": "#123456" } }))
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
  style.setProperty("--info-on-fill", "red")
  style.setProperty("--background", "red")
  style.setProperty("--unrelated", "kept")
  chooseColors(DEFAULT_THEME_COLORS)

  expect(style.getPropertyValue("--link")).toBe("")
  expect(style.getPropertyValue("--info")).toBe("")
  expect(style.getPropertyValue("--info-on-fill")).toBe("")
  expect(style.getPropertyValue("--background")).toBe("")
  expect(style.getPropertyValue("--unrelated")).toBe("kept")
  expect(JSON.parse(window.localStorage.getItem("vex-theme-variables-v5") ?? "null")).toEqual({
    light: null,
    dark: null,
  })
})

/** Every inline custom property on <html>, as the page applied them. */
function inlineTokens(): Record<string, string> {
  const style = document.documentElement.style
  const tokens: Record<string, string> = {}

  for (let index = 0; index < style.length; index += 1) {
    const name = style.item(index)

    tokens[name] = style.getPropertyValue(name)
  }

  return tokens
}

test("a saved Light resolves the same tokens as System while the Mac is light", () => {
  // The picker's promise: choosing Light is the same screen as leaving the appearance on System
  // while the Mac is light. Both reach one variant through `shownVariant` and one token set through
  // `themeVariables`, so what lands on <html> is the same map either way: nothing for Vex's own
  // look (the stylesheet's block applies), the derived tokens for a look that sets them. Only the
  // class on <html> tells the two paths apart, and no colour token reads it.
  const looks: ThemeColors[] = [
    DEFAULT_THEME_COLORS,
    {
      light: { preset: "nord", colors: null, custom: {} },
      dark: { preset: "nord", colors: null, custom: {} },
    },
  ]

  // A Mac in light appearance: the OS answer both paths read. The fixture's, asserted so a change
  // to it fails here with a reason rather than comparing against the wrong variant.
  expect(window.matchMedia("(prefers-color-scheme: dark)").matches).toBe(false)

  for (const colors of looks) {
    const root = document.documentElement.classList

    chooseColors(colors)
    chooseTheme("light")

    const saved = inlineTokens()

    expect(root.contains("light")).toBe(true)
    expect(root.contains("dark")).toBe(false)

    chooseTheme("system")

    expect(root.contains("light")).toBe(false)
    expect(root.contains("dark")).toBe(false)
    expect(inlineTokens()).toEqual(saved)
    expect(saved).toEqual(themeVariables(colors.light, "light") ?? {})

    // The preset look is the case that writes tokens; an empty map here would be vacuous.
    if (colors.light.preset === "nord") expect(Object.keys(saved).length).toBeGreaterThan(40)
  }
})
