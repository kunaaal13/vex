import { queryOptions } from "@tanstack/react-query"
import { PermissionAudit } from "@vex/core/protocol/permissions"

import { api, readJson } from "./api-client"
import { botKeys } from "./bot-keys"

/** Read definitions usable from route loaders and mounted observers. */
export const botQueries = {
  routines: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "routines"),
      queryFn: ({ signal }) =>
        readJson(
          api.v1.bots[":botId"].routines.$get(
            { param: { botId: String(botId) } },
            { init: { signal } },
          ),
        ),
      refetchInterval: 15_000,
    }),
  memoryFiles: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "memoryFiles"),
      queryFn: ({ signal }) =>
        readJson(
          api.v1.bots[":botId"]["memory-files"].$get(
            { param: { botId: String(botId) } },
            { init: { signal } },
          ),
        ),
    }),
  webhooks: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "webhooks"),
      queryFn: ({ signal }) =>
        readJson(
          api.v1.bots[":botId"].webhooks.$get(
            { param: { botId: String(botId) } },
            { init: { signal } },
          ),
        ),
    }),
  secrets: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "secrets"),
      queryFn: ({ signal }) =>
        readJson(
          api.v1.bots[":botId"].secrets.$get(
            { param: { botId: String(botId) } },
            { init: { signal } },
          ),
        ),
    }),
  permissionAudits: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "permissionAudits"),
      queryFn: async ({ signal }) =>
        PermissionAudit.array().parse(
          await readJson<unknown>(
            api.v1.bots[":botId"]["permission-audits"].$get(
              { param: { botId: String(botId) } },
              { init: { signal } },
            ),
          ),
        ),
      refetchInterval: 10_000,
    }),
}
