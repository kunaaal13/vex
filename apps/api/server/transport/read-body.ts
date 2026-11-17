/** Read at most the allowed bytes, including when Content-Length is missing or incorrect. */
export async function readBody(body: ReadableStream<Uint8Array> | null, limit: number) {
  let buffer = new ArrayBuffer(Math.min(limit, 65_536))
  let bytes = new Uint8Array(buffer)
  let size = 0
  const reader = body?.getReader()

  if (reader) {
    for (;;) {
      const { done, value } = await reader.read()

      if (done) break

      const nextSize = size + value.byteLength

      if (nextSize > limit) {
        void reader.cancel().catch(() => undefined)

        return null
      }

      if (nextSize > buffer.byteLength) {
        const expanded = new ArrayBuffer(Math.min(limit, Math.max(nextSize, buffer.byteLength * 2)))
        const next = new Uint8Array(expanded)

        next.set(bytes.subarray(0, size))
        buffer = expanded
        bytes = next
      }

      bytes.set(value, size)
      size = nextSize
    }
  }

  return size === buffer.byteLength ? buffer : buffer.slice(0, size)
}
