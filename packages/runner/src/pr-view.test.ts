import { describe, expect, test } from "bun:test"

import { parsePrView, rollupCi } from "./pr-view"

const view = (extra: object) =>
  JSON.stringify({
    number: 12,
    url: "https://github.com/acme/widgets/pull/12",
    state: "OPEN",
    isDraft: false,
    title: "Faster widgets",
    headRefName: "ada/fast",
    headRefOid: "abc",
    reviewDecision: "CHANGES_REQUESTED",
    statusCheckRollup: [],
    ...extra,
  })

describe("parsePrView", () => {
  test("reads the pull request, its review and its checks", () => {
    expect(
      parsePrView(view({ statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] })),
    ).toEqual({
      number: 12,
      url: "https://github.com/acme/widgets/pull/12",
      state: "open",
      title: "Faster widgets",
      headBranch: "ada/fast",
      headSha: "abc",
      review: "changes_requested",
      ci: "failing",
    })
    expect(parsePrView(view({ isDraft: true }))?.state).toBe("draft")
    expect(parsePrView(view({ state: "MERGED" }))?.state).toBe("merged")
  })

  test("is null for anything else", () => {
    expect(parsePrView("no pull requests found")).toBeNull()
    expect(parsePrView("{}")).toBeNull()
  })
})

test("rollupCi: a failure wins, then anything running", () => {
  expect(rollupCi([])).toBeNull()
  expect(rollupCi([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "PENDING" }])).toBe(
    "pending",
  )
  expect(rollupCi([{ status: "IN_PROGRESS", conclusion: null }, { state: "ERROR" }])).toBe(
    "failing",
  )
  expect(rollupCi([{ status: "COMPLETED", conclusion: "NEUTRAL" }, { state: "SUCCESS" }])).toBe(
    "passing",
  )
})
