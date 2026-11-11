import { queryOptions } from "@tanstack/react-query"

import { botKeys } from "./bot-keys"
import { readMemoryFiles } from "./bot-memory.functions"
import { readRules } from "./bot-rules.functions"
import { readRoutines } from "./routines.functions"
import { readWebhooks } from "./webhooks.functions"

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
  rules: (userId: string, botId: number) =>
    queryOptions({
      queryKey: botKeys.resource(userId, botId, "rules"),
      queryFn: ({ signal }) => readRules({ data: { userId, botId }, signal }),
    }),
}
