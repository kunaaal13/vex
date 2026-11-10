import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads the shared memory snapshot. */
export const readUserMemory = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => {
    const memory = await (await accountHub(data.userId)).getUserMemory()

    return { body: memory.body, updatedAt: memory.updatedAt }
  })
