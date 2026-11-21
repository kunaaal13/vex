import { expect, test } from "bun:test"

import { parseRunnerBearer } from "./runner-bearer"

const JOB = "0f8fad5b-d9cb-469f-a165-70867728950e"
const SECRET = "A".repeat(43)

test("a paired runner's credential names its account, runner and secret", () => {
  expect(parseRunnerBearer("Bearer user_1.runner-2.s3cret")).toEqual({
    kind: "runner",
    userId: "user_1",
    runnerId: "runner-2",
    secret: "s3cret",
  })
  expect(parseRunnerBearer("bearer  user_1.runner-2.s3cret")?.kind).toBe("runner")
})

test("a CI job token is told apart from a runner credential", () => {
  expect(parseRunnerBearer(`Bearer vci_${JOB}.${SECRET}`)).toEqual({
    kind: "ci-job",
    jobId: JOB,
    token: `vci_${JOB}.${SECRET}`,
  })
})

test("anything else is no credential at all", () => {
  for (const header of [
    null,
    "",
    "Bearer user.runner",
    "Bearer user.runner.secret.extra",
    "Bearer user..secret",
    "Basic user.runner.secret",
    "Bearer user.run ner.secret",
    `Bearer user.runner.${"x".repeat(257)}`,
  ]) {
    expect(parseRunnerBearer(header)).toBeNull()
  }
})
