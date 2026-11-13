import { describe, expect, test } from "bun:test"

import { clip, oneLine, plainText } from "./text"

describe("plainText", () => {
  test("drops emphasis, code and heading syntax but keeps the words", () => {
    expect(plainText("## Done\n\n**Refund** of `₹500` is *in*, ~~maybe~~ __sure__.")).toBe(
      "Done\n\nRefund of ₹500 is in, maybe sure.",
    )
  })

  test("links and images keep their text", () => {
    expect(plainText("See [the PR](https://x.dev/1) and ![chart](a.png) <https://x.dev>")).toBe(
      "See the PR and chart https://x.dev",
    )
  })

  test("lists, quotes, rules and fences lose their markers", () => {
    const markdown =
      "> quoted\n\n- one\n* two\n1. three\n- [x] four\n\n---\n\n```ts\nconst a = 1\n```"

    expect(plainText(markdown)).toBe("quoted\n\none\ntwo\nthree\nfour\n\nconst a = 1")
  })

  test("tables read as cells joined by dots", () => {
    expect(plainText("| Name | Price |\n| --- | ---: |\n| Tea | 20 |")).toBe(
      "Name · Price\nTea · 20",
    )
  })

  test("leaves snake_case and lone asterisks alone", () => {
    expect(plainText("set max_tokens to 2 * 3")).toBe("set max_tokens to 2 * 3")
  })
})

describe("clip and oneLine", () => {
  test("clips with an ellipsis only when longer", () => {
    expect(clip("short", 10)).toBe("short")
    expect(clip("a long sentence here", 10)).toBe("a long se…")
    expect(clip("a long sentence here", 10)).toHaveLength(10)
  })

  test("oneLine folds line breaks", () => {
    expect(oneLine(" a\n\nb\tc ")).toBe("a b c")
  })
})
