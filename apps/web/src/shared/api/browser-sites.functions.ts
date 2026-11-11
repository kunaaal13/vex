import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads saved browser sign-ins and which bots use each; never their cookies. */
export const readBrowserSites = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).listBrowserSites())
