import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads everyone on the instance with usage and limits; the hub refuses non-admins. */
export const readPeople = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).listPeople())
