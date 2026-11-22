import { queryOptions } from "@tanstack/react-query"
import { Bot } from "@vex/core/bots/schema"
import { StandingPermission } from "@vex/core/protocol/permissions"
import { ManagedComputerStatus } from "@vex/core/protocol/runner"

import { api, readJson } from "./api-client"
import { hubKeys } from "./hub-keys"

/** Shared read definitions; loaders and observers always use the same cache. */
export const hubQueries = {
  bots: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "bots"),
      queryFn: async ({ signal }) =>
        Bot.array().parse(await readJson<unknown>(api.v1.bots.$get({}, { init: { signal } }))),
    }),
  apiKeys: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "apiKeys"),
      queryFn: ({ signal }) => readJson(api.v1["api-keys"].$get({}, { init: { signal } })),
    }),
  customProvider: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "customProvider"),
      queryFn: ({ signal }) => readJson(api.v1["custom-provider"].$get({}, { init: { signal } })),
    }),
  plugins: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "plugins"),
      queryFn: ({ signal }) =>
        readJson(api.v1["plugins"].$get({ query: {} }, { init: { signal } })),
      // A sign-in finishes in the browser, so coming back to the window must refetch.
      staleTime: 0,
      refetchInterval: (query) =>
        query.state.data?.some((row) => row.state === "sign-in-started") ? 10_000 : false,
    }),
  connectorCredit: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "connectorCredit"),
      queryFn: async ({ signal }) => {
        const response = await api.v1.plugins.credit.$get({}, { init: { signal } })

        // Desktop builds can connect to Workers from before this read existed.
        if (response.status === 404) return null

        return readJson(Promise.resolve(response))
      },
      staleTime: 0,
      refetchInterval: (query) => (query.state.data ? 30_000 : false),
    }),
  /**
   * The apps Composio matches to `query`. Asked of the service rather than filtered from the rows
   * the screen already has, because Composio publishes far more apps than one read returns.
   */
  pluginSearch: (userId: string, query: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "plugins"), "search", query],
      queryFn: ({ signal }) =>
        readJson(api.v1["plugins"].$get({ query: { q: query } }, { init: { signal } })),
      enabled: query.length > 0,
      staleTime: 0,
      refetchInterval: (search) =>
        search.state.data?.some((row) => row.state === "sign-in-started") ? 10_000 : false,
    }),
  mcpServers: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "mcpServers"),
      queryFn: ({ signal }) => readJson(api.v1["mcp-servers"].$get({}, { init: { signal } })),
      // Sign-in finishes in the browser, so coming back to the window must refetch.
      staleTime: 0,
    }),
  rooms: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "rooms"),
      queryFn: ({ signal }) => readJson(api.v1.rooms.$get({}, { init: { signal } })),
    }),
  projects: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "projects"),
      queryFn: ({ signal }) => readJson(api.v1.projects.$get({}, { init: { signal } })),
    }),
  /** A project's chats across the user's bots; polled while the project page is open. */
  projectChats: (userId: string, projectId: number) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "projectChats"), projectId],
      queryFn: ({ signal }) =>
        readJson(
          api.v1.projects[":projectId"].chats.$get(
            { param: { projectId: String(projectId) } },
            { init: { signal } },
          ),
        ),
      refetchInterval: 15_000,
    }),
  /** One folder on a runner and its child folders (the home folder for null), for adding a project. */
  runnerDirs: (userId: string, runnerId: string, path: string | null) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "runnerDirs"), runnerId, path],
      queryFn: ({ signal }) =>
        readJson(
          api.v1.runners[":runnerId"].dirs.$get(
            { param: { runnerId }, query: { path: path ?? "" } },
            { init: { signal } },
          ),
        ),
      staleTime: 10_000,
      retry: false,
    }),
  inbox: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "inbox"),
      queryFn: ({ signal }) => readJson(api.v1.inbox.$get({}, { init: { signal } })),
      // The hub sends snapshots and refreshes after a reconnect.
      refetchOnWindowFocus: false,
    }),
  commitments: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "commitments"),
      queryFn: ({ signal }) => readJson(api.v1.commitments.$get({}, { init: { signal } })),
      refetchOnWindowFocus: false,
    }),
  commitmentHistory: (userId: string, id: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "commitmentHistory"), id],
      queryFn: ({ signal }) =>
        readJson(api.v1.commitments[":id"].history.$get({ param: { id } }, { init: { signal } })),
    }),
  commitmentChecks: (userId: string, id: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "commitmentChecks"), id],
      queryFn: ({ signal }) =>
        readJson(api.v1.commitments[":id"].checks.$get({ param: { id } }, { init: { signal } })),
    }),
  mcpDirectory: (userId: string, query: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "mcpDirectory"), query],
      queryFn: ({ signal }) =>
        readJson(api.v1["mcp-directory"].$get({ query: { query } }, { init: { signal } })),
      staleTime: 600_000,
    }),
  people: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "people"),
      queryFn: ({ signal }) => readJson(api.v1.people.$get({}, { init: { signal } })),
    }),
  publishedTemplate: (userId: string, botId: number) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "publishedTemplate"), botId],
      queryFn: ({ signal }) =>
        readJson(
          api.v1.bots[":botId"].template.$get(
            { param: { botId: String(botId) } },
            { init: { signal } },
          ),
        ),
    }),
  skills: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "skills"),
      queryFn: ({ signal }) => readJson(api.v1.skills.$get({}, { init: { signal } })),
    }),
  notificationSettings: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "notificationSettings"),
      queryFn: ({ signal }) =>
        readJson(api.v1.notifications.settings.$get({}, { init: { signal } })),
    }),
  notificationHistory: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "notificationHistory"),
      queryFn: ({ signal }) =>
        readJson(api.v1.notifications.history.$get({}, { init: { signal } })),
    }),
  desk: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "desk"),
      queryFn: ({ signal }) => readJson(api.v1.desk.$get({}, { init: { signal } })),
      refetchOnWindowFocus: false,
    }),
  browserSites: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "browserSites"),
      queryFn: ({ signal }) => readJson(api.v1["browser-sites"].$get({}, { init: { signal } })),
    }),
  /** Subscription plan usage (Claude Code, Codex); the hub reuses a read for 2 minutes. */
  planUsage: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "planUsage"),
      queryFn: ({ signal }) => readJson(api.v1["plan-usage"].$get({}, { init: { signal } })),
      refetchInterval: 5 * 60_000,
      staleTime: 2 * 60_000,
    }),
  runners: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "runners"),
      queryFn: ({ signal }) => readJson(api.v1.runners.$get({}, { init: { signal } })),
      // Pairing and removal invalidate this key, and a socket reconnect re-reads it; the poll only
      // has to notice a computer that dropped while the window sat open.
      refetchInterval: 15_000,
    }),
  managedComputer: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "managedComputer"),
      queryFn: async ({ signal }) =>
        ManagedComputerStatus.parse(
          await readJson<unknown>(api.v1["managed-computer"].$get({}, { init: { signal } })),
        ),
    }),
  templates: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "templates"),
      queryFn: ({ signal }) => readJson(api.v1.templates.$get({}, { init: { signal } })),
    }),
  userMemory: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "userMemory"),
      queryFn: ({ signal }) => readJson(api.v1["user-memory"].$get({}, { init: { signal } })),
    }),
  models: (userId: string, engineId: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "models"), engineId],
      queryFn: ({ signal }) =>
        readJson(api.v1.models.$get({ query: { engineId } }, { init: { signal } })),
      staleTime: 600_000,
    }),
  modelFacts: (userId: string, engineId: string, model: string) =>
    queryOptions({
      queryKey: [...hubKeys.resource(userId, "modelFacts"), engineId, model],
      queryFn: ({ signal }) =>
        readJson(api.v1["model-facts"].$get({ query: { engineId, model } }, { init: { signal } })),
      staleTime: 600_000,
    }),
  standingPermissions: (userId: string) =>
    queryOptions({
      queryKey: hubKeys.resource(userId, "standingPermissions"),
      queryFn: async ({ signal }) =>
        StandingPermission.array().parse(
          await readJson<unknown>(api.v1.permissions.$get({}, { init: { signal } })),
        ),
    }),
}
