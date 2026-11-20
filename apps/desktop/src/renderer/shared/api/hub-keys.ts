/** Every account-level cache resource; keys, invalidations and reconnect policy name only these. */
export const HUB_RESOURCES = [
  "bots",
  "apiKeys",
  "customProvider",
  "mcpServers",
  "plugins",
  "mcpDirectory",
  "rooms",
  "projects",
  "projectChats",
  "inbox",
  "commitments",
  "commitmentHistory",
  "commitmentChecks",
  "skills",
  "runners",
  "managedComputer",
  "runnerDirs",
  "templates",
  "publishedTemplate",
  "userMemory",
  "people",
  "instanceActivity",
  "models",
  "modelFacts",
  "browserSites",
  "desk",
  "notificationSettings",
  "notificationHistory",
  "planUsage",
  "standingPermissions",
] as const

/** One account-level cache resource. */
export type HubResource = (typeof HUB_RESOURCES)[number]

/** Account-scoped identities shared by loaders, mutations, and realtime reconciliation. */
export const hubKeys = {
  account: (userId: string) => ["account", userId] as const,
  resource: (userId: string, resource: HubResource) => ["account", userId, resource] as const,
}
