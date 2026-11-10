import { describe, expect, test } from "bun:test"

import { InboxSearch } from "./inbox-search"

describe("inbox URL state", () => {
  test("omitted and malformed filters fall back without blocking navigation", () => {
    expect(InboxSearch.parse({})).toEqual({ filter: "all", closed: false })
    expect(InboxSearch.parse({ filter: "unknown", closed: "bad", commitment: 42 })).toEqual({
      filter: "all",
      closed: false,
    })
  })

  test("selection stores identity, not a copy of an editable record", () => {
    expect(
      InboxSearch.parse({ filter: "commitments", closed: true, commitment: "tracked-1" }),
    ).toEqual({ filter: "commitments", closed: true, commitment: "tracked-1" })
  })
})
