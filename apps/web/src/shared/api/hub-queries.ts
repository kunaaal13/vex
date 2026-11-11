import { queryOptions } from "@tanstack/react-query"

import { readApiKeys } from "./api-keys.functions"
import { readBots } from "./bots.functions"
import { readBrowserSites } from "./browser-sites.functions"
import {
  readCommitmentChecks,
  readCommitmentHistory,
  readCommitments,
} from "./commitments.functions"
import { readDesk } from "./desk.functions"
import { hubKeys } from "./hub-keys"
import { readInbox } from "./inbox.functions"
import { readMcpDirectory, readMcpServers } from "./mcp-servers.functions"
import { readModelFacts, readModels } from "./models.functions"
import { readNotificationHistory, readNotificationSettings } from "./notifications.functions"
import { readPeople } from "./people.functions"
import { readRooms } from "./rooms.functions"
import { readRunners } from "./runners.functions"
import { readSkills } from "./skills.functions"
import { readPublishedTemplate, readTemplates } from "./templates.functions"
import { readUserMemory } from "./user-memory.functions"

/** Shared read definitions; loaders and observers always use the same cache. */
export const hubQueries = {
  bots: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "bots"),
      queryFn: ({ signal }) => readBots({ data: { userId }, signal }),
    }),
  apiKeys: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "apiKeys"),
      queryFn: ({ signal }) => readApiKeys({ data: { userId }, signal }),
    }),
  mcpServers: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "mcpServers"),
      queryFn: ({ signal }) => readMcpServers({ data: { userId }, signal }),
    }),
  rooms: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "rooms"),
      queryFn: ({ signal }) => readRooms({ data: { userId }, signal }),
    }),
  inbox: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "inbox"),
      queryFn: ({ signal }) => readInbox({ data: { userId }, signal }),
    }),
  commitments: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "commitments"),
      queryFn: ({ signal }) => readCommitments({ data: { userId }, signal }),
    }),
  commitmentHistory: (userId: string, id: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "commitmentHistory"), id],
      queryFn: ({ signal }) => readCommitmentHistory({ data: { userId, id }, signal }),
    }),
  commitmentChecks: (userId: string, id: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "commitmentChecks"), id],
      queryFn: ({ signal }) => readCommitmentChecks({ data: { userId, id }, signal }),
    }),
  mcpDirectory: (userId: string, query: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "mcpDirectory"), query],
      queryFn: ({ signal }) => readMcpDirectory({ data: { userId, query }, signal }),
      staleTime: 600_000,
    }),
  people: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "people"),
      queryFn: ({ signal }) => readPeople({ data: { userId }, signal }),
    }),
  publishedTemplate: (userId: string, botId: number) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "publishedTemplate"), botId],
      queryFn: ({ signal }) => readPublishedTemplate({ data: { userId, botId }, signal }),
    }),
  skills: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "skills"),
      queryFn: ({ signal }) => readSkills({ data: { userId }, signal }),
    }),
  notificationSettings: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "notificationSettings"),
      queryFn: ({ signal }) => readNotificationSettings({ data: { userId }, signal }),
    }),
  notificationHistory: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "notificationHistory"),
      queryFn: ({ signal }) => readNotificationHistory({ data: { userId }, signal }),
    }),
  desk: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "desk"),
      queryFn: ({ signal }) => readDesk({ data: { userId }, signal }),
    }),
  browserSites: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "browserSites"),
      queryFn: ({ signal }) => readBrowserSites({ data: { userId }, signal }),
    }),
  runners: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "runners"),
      queryFn: ({ signal }) => readRunners({ data: { userId }, signal }),
      refetchInterval: 5000,
    }),
  templates: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "templates"),
      queryFn: ({ signal }) => readTemplates({ data: { userId }, signal }),
    }),
  userMemory: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "userMemory"),
      queryFn: ({ signal }) => readUserMemory({ data: { userId }, signal }),
    }),
  models: (userId: string, engineId: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "models"), engineId],
      queryFn: ({ signal }) => readModels({ data: { userId, engineId }, signal }),
      staleTime: 600_000,
    }),
  modelFacts: (userId: string, engineId: string, model: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "modelFacts"), engineId, model],
      queryFn: ({ signal }) => readModelFacts({ data: { userId, engineId, model }, signal }),
      staleTime: 600_000,
    }),
}
