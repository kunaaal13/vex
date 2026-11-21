import { expect, test } from "bun:test"

import { imageSource } from "./image-source"

const ORIGIN = "app://vex"

test("the app's own, data and blob images show inline", () => {
  expect(imageSource("/api/attachments/a.png", ORIGIN)).toEqual({ kind: "inline" })
  expect(imageSource("app://vex/api/attachments/a.png", ORIGIN)).toEqual({ kind: "inline" })
  expect(imageSource("data:image/png;base64,AAAA", ORIGIN)).toEqual({ kind: "inline" })
  expect(imageSource("blob:app://vex/1234", ORIGIN)).toEqual({ kind: "inline" })
})

test("an image on another site is remote and names its host", () => {
  expect(imageSource("https://tracker.example/pixel.png?u=1", ORIGIN)).toEqual({
    kind: "remote",
    host: "tracker.example",
  })
  expect(imageSource("//cdn.example/a.png", "https://vex.app")).toEqual({
    kind: "remote",
    host: "cdn.example",
  })
})
