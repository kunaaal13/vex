import { describe, expect, test } from "bun:test"

import { GallerySearch } from "./gallery-search"

describe("gallery URL state", () => {
  test("empty links retain the default catalog view", () => {
    expect(GallerySearch.parse({})).toEqual({ category: "All", q: "" })
  })

  test("malformed optional filters are safe", () => {
    expect(GallerySearch.parse({ category: "unknown", q: 42 })).toEqual({ category: "All", q: "" })
  })

  test("category, search and selected template survive serialization", () => {
    const search = { category: "Personal", q: "trip planner", template: "travel" } as const

    expect(GallerySearch.parse(JSON.parse(JSON.stringify(search)))).toEqual(search)
  })
})
