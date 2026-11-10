import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads the current inbox snapshot. */
export const readInbox = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).inbox())
