import { z } from "zod"

/** The only provider and operation this Worker serves. */
export const PROVIDER = "opencode-go"
export const OPERATION = "review"

/** Canonical account IDs and high-entropy service or grant tokens. */
export const AccountId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
export const MachineToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const GrantToken = z.string().regex(/^vvg_[A-Za-z0-9_-]{43}$/)
export const GrantId = z.uuid()

/** Bound credentials, grants and model inputs before entering storage or inference. */
export const KeyInput = z.strictObject({ key: z.string().regex(/^[!-~]{12,4096}$/) })
export const GrantInput = z.strictObject({
  provider: z.literal(PROVIDER),
  operation: z.literal(OPERATION),
  uses: z.int().min(1).max(9),
  ttlSeconds: z.int().min(1).max(900),
})
export const ReviewInput = z.strictObject({
  system: z.string().min(1).max(16_000),
  prompt: z.string().min(1).max(100_000),
})

/** Read and validate one bounded JSON message without returning parser errors. */
export async function readJson<Schema extends z.ZodType>(
  message: Request | Response,
  schema: Schema,
  limit: number,
): Promise<z.output<Schema> | null> {
  const reader = message.body?.getReader()

  if (!reader) return null

  const buffer = new Uint8Array(limit)
  let size = 0

  try {
    for (;;) {
      const { value, done } = await reader.read()

      if (done) break

      if (size + value.byteLength > limit) {
        void reader.cancel().catch(() => undefined)

        return null
      }

      buffer.set(value, size)
      size += value.byteLength
    }

    const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
      buffer.subarray(0, size),
    )
    const parsed = schema.safeParse(JSON.parse(json))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}
