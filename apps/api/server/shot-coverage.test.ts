import { expect, test } from "bun:test"

import { ALL_SHOT_ROUTES } from "../../desktop/src/shots/routes"
import { pages } from "./pages"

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
