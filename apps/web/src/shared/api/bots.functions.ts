import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads the authenticated account's bot roster without a browser socket. */
export const readBots = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).listBots())
