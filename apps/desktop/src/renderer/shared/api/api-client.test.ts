import { expect, test } from "bun:test"

import { ApiFailure, describeFailure, SessionExpiredError } from "@vex/core/shared/failure"

import { readJson } from "./api-client"

function reply<T>(status: number, body: T) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  })
}

test("a lost session says so and keeps the page it happened on", async () => {
  window.history.pushState({}, "", "/bots/1?thread=2")

  const failure = await readJson(reply(401, { error: "Unauthorized" })).catch(
    (cause: unknown) => cause,
  )

  expect(failure).toBeInstanceOf(SessionExpiredError)
  expect((failure as SessionExpiredError).returnTo).toBe("/bots/1?thread=2")
  expect(describeFailure(failure, "Could not load.").signIn).toBe(true)
})

test("a refused write carries its status and the API's own sentence", async () => {
  const failure = await readJson(reply(400, { error: "Keep the name to 40 characters." })).catch(
    (cause: unknown) => cause,
  )

  expect(failure).toBeInstanceOf(ApiFailure)
  expect(describeFailure(failure, "Could not save.")).toMatchObject({
    kind: "refused",
    message: "Keep the name to 40 characters.",
  })
})

test("a server failure without a body still names what the person can do", async () => {
  const pending = Promise.resolve({
    ok: false,
    status: 500,
    json: () => Promise.reject(new Error("not json")),
  })
  const failure = await readJson(pending).catch((cause: unknown) => cause)

  expect(describeFailure(failure, "Could not load.")).toMatchObject({
    kind: "server",
    message: "Vex hit an unexpected problem, so this may not have gone through. Check first.",
  })
})

test("a successful read returns the body", async () => {
  expect(await readJson(reply(200, { bots: [1] }))).toEqual({ bots: [1] })
})
