/**
 * Reading a remote body without trusting its size: every reader stops at a byte limit and cancels
 * the stream, so a hostile or broken server cannot make a Worker buffer more than it allows.
 */

/** A body that went past the reader's byte limit. */
export class BodyTooLarge extends Error {
  constructor(message = "The response is larger than Vex reads.") {
    super(message)
    this.name = "BodyTooLarge"
  }
}

interface ByteReader {
  read(): Promise<
    { done: true; value?: Uint8Array | undefined } | { done: false; value: Uint8Array }
  >
  cancel(): Promise<void>
  releaseLock(): void
}

function joined(chunks: readonly Uint8Array[], total: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(total)
  let at = 0

  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }

  return out
}

/** Reads a stream to its end, throwing `tooLarge()` (and cancelling it) past `maxBytes`. */
async function readAll(
  reader: ByteReader,
  maxBytes: number,
  tooLarge: () => Error,
): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    for (;;) {
      const { done, value } = await reader.read()

      if (done) break

      total += value.byteLength

      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined)

        throw tooLarge()
      }

      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  return joined(chunks, total)
}

/** A response body as bytes, refused past `maxBytes` (by its declared length or as it streams). */
export async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  tooLarge: () => Error = () => new BodyTooLarge(),
): Promise<Uint8Array<ArrayBuffer>> {
  const body = response.body

  if (!body) return new Uint8Array()

  if (Number(response.headers.get("content-length")) > maxBytes) {
    void body.cancel().catch(() => undefined)

    throw tooLarge()
  }

  return readAll(body.getReader(), maxBytes, tooLarge)
}

/** A response body as UTF-8 text, refused past `maxBytes`. */
export async function readBoundedText(
  response: Response,
  maxBytes: number,
  tooLarge: () => Error = () => new BodyTooLarge(),
): Promise<string> {
  return new TextDecoder().decode(await readBoundedBytes(response, maxBytes, tooLarge))
}

/** Copies a byte stream into a writer, closing it at the end and aborting it on a failure. */
async function feed(
  body: ReadableStream<Uint8Array>,
  sink: WritableStreamDefaultWriter<BufferSource>,
): Promise<void> {
  const source = body.getReader()

  try {
    for (;;) {
      const { done, value } = await source.read()

      if (done) break

      await sink.write(new Uint8Array(value))
    }

    await sink.close()
  } catch (cause) {
    await sink.abort(cause).catch(() => undefined)
  }
}

/** Decompresses a gzip stream, throwing `tooLarge()` once the output passes `maxBytes`. */
export async function gunzipBounded(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  tooLarge: () => Error = () => new BodyTooLarge(),
): Promise<Uint8Array<ArrayBuffer>> {
  const gzip = new DecompressionStream("gzip")

  // Feeds the download in; a broken download aborts the decompressor, which the reads below see.
  void feed(body, gzip.writable.getWriter())

  return readAll(gzip.readable.getReader(), maxBytes, tooLarge)
}
