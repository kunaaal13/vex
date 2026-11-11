import { WriteUserMemoryInput } from "@kriyabot/protocol/hub-socket"
import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** USER.md as the settings editor sees it; `updatedAt` is null until it is first written. */
export interface UserMemory {
  body: string
  updatedAt: number | null
}

/** What a revision-checked save returns: the saved file, or the newer one it would overwrite. */
export type WriteUserMemoryResult =
  | { status: "saved"; memory: UserMemory }
  | { status: "conflict"; memory: UserMemory }

/** Reads the shared memory snapshot. */
export const readUserMemory = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }): Promise<UserMemory> => {
    const memory = await (await accountHub(data.userId)).getUserMemory()

    return { body: memory.body, updatedAt: memory.updatedAt }
  })

/** Saves USER.md only if it is still the version the editor loaded (`expectedUpdatedAt`). */
export const writeUserMemory = createServerFn({ method: "POST" })
  .validator(AccountInput.extend(WriteUserMemoryInput.shape))
  .handler(async ({ data }): Promise<WriteUserMemoryResult> => {
    const hub = await accountHub(data.userId)

    const result = await hub.writeUserMemory({
      body: data.body,
      expectedUpdatedAt: data.expectedUpdatedAt,
    })

    const memory = { body: result.memory.body, updatedAt: result.memory.updatedAt }

    return result.saved ? { status: "saved", memory } : { status: "conflict", memory }
  })
