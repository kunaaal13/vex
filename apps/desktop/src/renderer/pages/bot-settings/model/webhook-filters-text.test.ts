import { expect, test } from "bun:test"

import { matchText, parseEvents, parseMatch } from "./webhook-filters-text"

test("parseEvents splits on commas and spaces, each once", () => {
  expect(parseEvents(" pull_request, push  push,workflow_run.completed ")).toEqual([
    "pull_request",
    "push",
    "workflow_run.completed",
  ])
})

test("parseMatch reads JSON values or plain text, and names a bad line", () => {
  expect(
    parseMatch('/action = "closed"\n\n/pull_request/merged = true\n/ref = refs/heads/main'),
  ).toEqual({
    filters: [
      { pointer: "/action", equals: "closed" },
      { pointer: "/pull_request/merged", equals: true },
      { pointer: "/ref", equals: "refs/heads/main" },
    ],
  })
  expect(parseMatch("/action = 1\naction = x")).toEqual({ badLine: 2 })
  expect(parseMatch("/action")).toEqual({ badLine: 1 })
})

test("matchText writes what parseMatch reads", () => {
  const filters = [{ pointer: "/count", equals: 3 }]

  expect(parseMatch(matchText({ events: [], match: filters }))).toEqual({ filters })
})
