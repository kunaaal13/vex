import { expect, test } from "bun:test"

import { normalizeOrigin, runnerAuthorization } from "./config"

test("runnerAuthorization joins the pairing into a bearer token", () => {
  const config = { url: "https://k.example", userId: "u", runnerId: "r", secret: "s", name: "Mac" }

  expect(runnerAuthorization(config)).toBe("Bearer u.r.s")
})

test("normalizeOrigin drops trailing slashes", () => {
  expect(normalizeOrigin("https://k.example//")).toBe("https://k.example")
})
