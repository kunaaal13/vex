import { expect, test } from "bun:test"

import { readBody } from "./read-body"

/** A request body stream that yields `chunks` in order. */
function body(...chunks: readonly string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))

      controller.close()
    },
  })
}

/** The decoded bytes a read returned, or null when the body was too large. */
function textOf(buffer: ArrayBuffer | null): string | null {
  return buffer ? new TextDecoder().decode(buffer) : null
}

test("reads a body up to exactly the limit", async () => {
  expect(textOf(await readBody(body("abcd", "ef"), 6))).toBe("abcdef")
})

test("a body over the limit is rejected", async () => {
  expect(await readBody(body("abcd", "efgh"), 6)).toBeNull()
})

test("a missing body reads as empty", async () => {
  expect(textOf(await readBody(null, 6))).toBe("")
})

test("Content-Length is not trusted when it disagrees with the body", async () => {
  const short = new Request("https://example.test", {
    method: "POST",
    headers: { "content-length": "100" },
    body: "ab",
  })
  const long = new Request("https://example.test", {
    method: "POST",
    headers: { "content-length": "2" },
    body: "abcdef",
  })

  expect(textOf(await readBody(short.body, 4))).toBe("ab")
  expect(await readBody(long.body, 4)).toBeNull()
})
