import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

import { pages } from "../../../api/server/pages"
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

test("retired static page destinations retain their actual redirect and miss responses", async () => {
  const download = await pages.request("/download")
  const invite = await pages.request("/invite/shot-code")

  expect(download.status).toBe(302)
  expect(download.headers.get("location")).toBe("/")
  expect(invite.status).toBe(404)
})

test("registered connection handoff pages render locally without external navigation", async () => {
  for (const name of ["server-connected", "server-connection-failed"]) {
    const route = ALL_SHOT_ROUTES.find((entry) => entry.name === name)

    expect(route).toBeDefined()

    if (!route) throw new Error(`Missing capture route ${name}`)

    const response = await pages.request(route.path)
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain("Open Vex")
    expect(html).not.toContain('http-equiv="refresh"')
    expect(route.expect?.contrast).toBe(4.5)
    expect(route.expect?.clipped).toBe(0)
  }
})
