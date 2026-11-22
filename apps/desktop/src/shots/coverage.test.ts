import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

import { MEASURE, PAGE_TEXT } from "./measure"
import { ALL_SHOT_ROUTES } from "./routes"

test("capture assertions retain page state after a long sidebar", () => {
  const sidebar = "Workspace navigation ".repeat(20)
  const state = "Where should your bots run? Open security settings"
  const text = runInNewContext(PAGE_TEXT, {
    document: { body: { innerText: `  ${sidebar}\n${state}  ` } },
  })

  expect(text).toBe(`${sidebar}${state}`)
  expect(text.length).toBeGreaterThan(200)
  expect(MEASURE).toContain(`text: ${PAGE_TEXT},`)
})

test("sign-up declares its intentional landing route without exempting other routes", () => {
  const signup = ALL_SHOT_ROUTES.find((route) => route.name === "sign-up")
  const signin = ALL_SHOT_ROUTES.find((route) => route.name === "sign-in")

  expect(signup?.path).toBe("/sign-up")
  expect(signup?.expectedPath).toBe("/sign-in")
  expect(signin?.expectedPath).toBeUndefined()
})
