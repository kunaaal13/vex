import { describe, expect, test } from "bun:test"

import { Hono } from "hono"

import { PAGE_MISS_HEADER, pages, pageMissed } from "./pages"

/** The router's own env is only read by routes these requests never reach. */
const env = {} as Env

describe("pageMissed", () => {
  test("a path the server pages do not own is marked, so the app answers it", async () => {
    const response = await pages.fetch(new Request("https://vex.test/bots/1"), env)

    expect(response.status).toBe(404)
    expect(pageMissed(response)).toBe(true)
  })

  test("a route that copies the header cannot pass for a miss", async () => {
    const other = new Hono().get("/copycat", (c) => {
      const response = c.text("gone", 404)

      response.headers.set(PAGE_MISS_HEADER, "1")

      return response
    })
    const response = await other.fetch(new Request("https://vex.test/copycat"))

    expect(pageMissed(response)).toBe(false)
  })

  test("a route that answers 404 on purpose is not a miss", async () => {
    const own = new Hono().get("/deliberately-gone", (c) => c.text("gone", 404))
    const response = await own.fetch(new Request("https://vex.test/deliberately-gone"))

    expect(response.status).toBe(404)
    expect(pageMissed(response)).toBe(false)
  })

  test("the webhook with no signing secret answers 503, which WorkOS retries", async () => {
    const response = await pages.fetch(
      new Request("https://vex.test/auth/workos/events", { method: "POST", body: "{}" }),
      env,
    )

    expect(response.status).toBe(503)
    expect(pageMissed(response)).toBe(false)
  })
})
