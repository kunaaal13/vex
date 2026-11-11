import { SearchMcpDirectoryInput } from "@kriyabot/protocol/hub-socket"
import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads connected MCP server summaries. */
export const readMcpServers = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).listMcpServers())

/** Searches the public MCP Registry for remote servers. */
export const readMcpDirectory = createServerFn({ method: "GET" })
  .validator(AccountInput.extend(SearchMcpDirectoryInput.shape))
  .handler(async ({ data }) =>
    (await accountHub(data.userId)).searchMcpDirectory({ query: data.query }),
  )
