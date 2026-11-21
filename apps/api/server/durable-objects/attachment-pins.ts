import type { AttachmentRef } from "@vex/core/attachments/schema"
import { socketError } from "@vex/core/protocol/socket-error"
import { headAttachment } from "@vex/server/attachments/store"
import { getAgentByName } from "agents/routing"

/** Protects files until the caller has durably recorded their next reference. */
export async function withAttachmentPins<T>(
  env: Env,
  userId: string,
  refs: readonly AttachmentRef[],
  write: (stored: AttachmentRef[]) => Promise<T>,
): Promise<T> {
  if (!refs.length) return write([])

  const hub = await getAgentByName(env.USER_HUB, userId)
  const token = crypto.randomUUID()

  try {
    await hub.pinAttachments({ token, ids: refs.map((ref) => ref.id) })
    const found = await Promise.all(refs.map((ref) => headAttachment(env.BLOBS, userId, ref.id)))
    const missing = refs.find((_, index) => !found[index])

    if (missing)
      throw socketError("invalid_input", `${missing.name} is no longer uploaded. Attach it again.`)

    return await write(found.flatMap((ref) => (ref ? [ref] : [])))
  } finally {
    let released = false

    for (let attempt = 0; attempt < 2 && !released; attempt++) {
      released = await hub
        .releaseAttachments({ token })
        .then(() => true)
        .catch(() => false)
    }

    if (!released) console.warn("Could not release attachment pins.")
  }
}
