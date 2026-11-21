import { expect, test } from "bun:test"

import { isRunnerOrigin, normalizeOrigin, RunnerConfig, runnerAuthorization } from "./config"

test("runnerAuthorization joins the pairing into a bearer token", () => {
  const config = { url: "https://k.example", userId: "u", runnerId: "r", secret: "s", name: "Mac" }

  expect(runnerAuthorization(config)).toBe("Bearer u.r.s")
})

test("normalizeOrigin drops trailing slashes", () => {
  expect(normalizeOrigin("https://k.example//")).toBe("https://k.example")
})

test("isRunnerOrigin takes https, and plain http only to this computer", () => {
  expect(isRunnerOrigin("https://vex.example")).toBe(true)
  expect(isRunnerOrigin("http://localhost:8787")).toBe(true)
  expect(isRunnerOrigin("http://127.0.0.1:8787")).toBe(true)
  expect(isRunnerOrigin("http://vex.example")).toBe(false)
  expect(isRunnerOrigin("ws://vex.example")).toBe(false)
  expect(isRunnerOrigin("not a url")).toBe(false)
  expect(
    RunnerConfig.safeParse({
      url: "http://vex.example",
      userId: "u",
      runnerId: "r",
      secret: "s",
      name: "M",
    }).success,
  ).toBe(false)
})
