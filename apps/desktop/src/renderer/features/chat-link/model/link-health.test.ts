import { expect, test } from "bun:test"

import { linkLook } from "./link-health"

test("linkLook colours by CI, then review, and by how a closed item ended", () => {
  expect(linkLook({ state: "open", ci: "failing", review: "approved" })).toEqual({
    dot: "bg-destructive",
    label: "Open · CI failing · approved",
  })
  expect(linkLook({ state: "open", ci: "passing", review: "changes_requested" }).dot).toBe(
    "bg-warning",
  )
  expect(linkLook({ state: "draft", ci: "pending", review: null }).dot).toBe("bg-info")
  expect(linkLook({ state: "open", ci: null, review: null }).dot).toBe("bg-muted-foreground/50")
  expect(linkLook({ state: "merged", ci: "failing", review: null })).toEqual({
    dot: "bg-brand",
    label: "Merged",
  })
})
