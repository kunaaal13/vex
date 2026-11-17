import { expect, test } from "bun:test"

import { vexMarkSvg } from "./mark"

test("the mark is the whole point-cloud orb, inked in the page's colour", () => {
  const svg = vexMarkSvg(56)
  const dots = svg.match(/<circle cx="[\d.]+" cy="[\d.]+" r="[\d.]+" opacity="[\d.]+"\/>/g)

  expect(
    svg.startsWith('<svg width="56" height="56" viewBox="3 3 58 58" fill="currentColor"'),
  ).toBe(true)
  expect(dots).toHaveLength(566)
  expect(svg.endsWith("</svg>")).toBe(true)
})

test("the mark takes the size it is drawn at", () => {
  expect(vexMarkSvg(64).startsWith('<svg width="64" height="64"')).toBe(true)
})
