import { expect, test } from "bun:test"

import { BodyTooLarge, gunzipBounded, readBoundedBytes, readBoundedText } from "./bounded-body"

/** A response that streams `chunks` without declaring its length, recording a cancel. */
function streamed(chunks: string[]) {
  const state = { cancelled: false }
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift()

      if (next === undefined) controller.close()
      else controller.enqueue(encoder.encode(next))
    },
    cancel() {
      state.cancelled = true
    },
  })

  return { response: new Response(body), state }
}

test("a body within the limit is read whole", async () => {
  const { response } = streamed(["hello ", "world"])

  expect(await readBoundedText(response, 11)).toBe("hello world")
})

test("a streamed body past the limit is refused and cancelled", async () => {
  const { response, state } = streamed(["12345", "67890", "never read"])

  expect(readBoundedText(response, 8)).rejects.toBeInstanceOf(BodyTooLarge)
  await Bun.sleep(0)
  expect(state.cancelled).toBe(true)
})

test("a declared length past the limit is refused before reading", async () => {
  const response = new Response("x".repeat(20), { headers: { "content-length": "20" } })

  expect(readBoundedBytes(response, 10, () => new Error("too big"))).rejects.toThrow("too big")
})

test("gzip output past the limit is refused", async () => {
  const zipped = Bun.gzipSync(new TextEncoder().encode("a".repeat(10_000)))
  const ok = await gunzipBounded(new Response(zipped).body!, 10_000)

  expect(ok.byteLength).toBe(10_000)
  expect(gunzipBounded(new Response(zipped).body!, 9_999)).rejects.toBeInstanceOf(BodyTooLarge)
})
