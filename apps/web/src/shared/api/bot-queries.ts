import { queryOptions } from "@tanstack/react-query"

import { readMemoryFiles } from "./bot-memory.functions"
import { readRoutines } from "./routines.functions"
import { readWebhooks } from "./webhooks.functions"

/** Bot-scoped resources share one cache across settings and overview pages. */
export const botKeys = {
  resource: (userId: string, botId: number, resource: string) =>
    ["account", userId, "bot", botId, resource] as const,
}

/** Read definitions usable from route loaders and mounted observers. */
export const botQueries = {
  routines: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "routines"),
      queryFn: ({ signal }) => readRoutines({ data: { userId, botId }, signal }),
      refetchInterval: 15_000,
    }),
  memoryFiles: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "memoryFiles"),
      queryFn: ({ signal }) => readMemoryFiles({ data: { userId, botId }, signal }),
    }),
  webhooks: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "webhooks"),
      queryFn: ({ signal }) => readWebhooks({ data: { userId, botId }, signal }),
    }),
}
