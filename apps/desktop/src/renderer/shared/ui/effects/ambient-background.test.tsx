import { afterEach, expect, test } from "bun:test"

import { act, cleanup, render, renderHook } from "@testing-library/react"

import { useBackgroundStyle } from "@/shared/hooks/use-background-style"
import { chooseColors, chooseTheme } from "@/shared/lib/theme"
import { DEFAULT_THEME_COLORS, withPreset } from "@/shared/lib/theme-tokens"

import { AmbientTexture, TextureSample } from "./ambient-background"

afterEach(() => {
  cleanup()
  chooseColors(DEFAULT_THEME_COLORS)
  chooseTheme("system")
})

test("grain and dither render static decorative textures in the page and picker", () => {
  for (const style of ["grain", "dither"] as const) {
    const view = render(
      <>
        <AmbientTexture style={style} />
        <TextureSample style={style} />
      </>,
    )
    const textures = view.container.querySelectorAll(".ambient-texture")

    expect(textures.length).toBe(2)

    for (const texture of textures) {
      expect(texture.getAttribute("aria-hidden")).toBe("true")
      expect(texture.classList.contains("ambient-grain")).toBe(style === "grain")
    }

    expect(view.container.querySelector("canvas")).toBeNull()
    view.unmount()
  }
})

test("plain renders no decorative texture", () => {
  const view = render(<AmbientTexture style="plain" />)

  expect(view.container.childElementCount).toBe(0)
})

test("texture selection persists independently of appearance and preset switches", () => {
  const first = renderHook(() => useBackgroundStyle())
  const second = renderHook(() => useBackgroundStyle())

  act(() => first.result.current[1]("grain"))
  act(() => {
    chooseColors({
      light: withPreset(DEFAULT_THEME_COLORS.light, "nord"),
      dark: withPreset(DEFAULT_THEME_COLORS.dark, "nord"),
    })
    chooseTheme("dark")
    chooseTheme("light")
  })

  expect(second.result.current[0]).toBe("grain")
  expect(window.localStorage.getItem("vex-background-style")).toBe("grain")
  act(() => first.result.current[1]("invalid"))
  expect(second.result.current[0]).toBe("grain")
  act(() => first.result.current[1]("dither"))
  expect(second.result.current[0]).toBe("dither")
  act(() => first.result.current[1]("dots"))
})
