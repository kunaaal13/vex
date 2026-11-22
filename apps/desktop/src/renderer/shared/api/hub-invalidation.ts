import type { HubResource } from "./hub-keys"

/** UserHub RPC methods the browser calls over the account socket. */
export type HubMethod =
  | "createBot"
  | "previewBotAvatar"
  | "greetingContext"
  | "updateBot"
  | "deleteBot"
  | "draftRole"
  | "createRoom"
  | "updateRoom"
  | "deleteRoom"
  | "createProject"
  | "updateProject"
  | "deleteProject"
  | "startProjectChat"
  | "setProjectSettings"
  | "setProjectTeam"
  | "changeCommitment"
  | "setCommitmentChecks"
  | "snoozeCommitment"
  | "editCommitment"
  | "checkCommitmentNow"
  | "updateInboxThread"
  | "restoreInboxThread"
  | "setApiKey"
  | "removeApiKey"
  | "setCustomProvider"
  | "removeCustomProvider"
  | "connectMcpServer"
  | "connectPlugin"
  | "disconnectPlugin"
  | "listPlugins"
  | "disconnectMcpServer"
  | "setBotServers"
  | "setBotTool"
  | "checkSandbox"
  | "setUserMemory"
  | "userMemoryHistory"
  | "restoreUserMemory"
  | "setPersonLimit"
  | "saveSkill"
  | "previewSkills"
  | "installSkills"
  | "deleteSkill"
  | "setSkillGlobal"
  | "setBotSkills"
  | "testPush"
  | "createRunnerPairing"
  | "provisionManagedComputer"
  | "removeManagedComputer"
  | "renameRunner"
  | "deleteRunner"
  | "uninstallRunner"
  | "startEngineLogin"
  | "engineLoginStatus"
  | "submitEngineLogin"
  | "installTemplate"
  | "publishTemplate"
  | "unpublishTemplate"
  | "setBrowserSiteBots"
  | "forgetBrowserSite"
  | "actOnDeskCard"
  | "updateDeskCard"
  | "setNotificationSettings"
  | "addStandingPermission"
  | "updateStandingPermission"
  | "deleteStandingPermission"

const ENGINE_ACCESS = ["apiKeys", "models", "modelFacts", "planUsage"] as const

const CUSTOM_ACCESS = ["customProvider", "models", "modelFacts", "planUsage"] as const

/**
 * Resources each successful hub command makes stale. Exhaustive, so a new command must state
 * its effect; `[]` means it changes nothing cached. Engine logins list their effect for the
 * `done` state only (see `hub.tsx`).
 */
export const hubInvalidations = {
  createBot: ["bots", "templates", "runners", "managedComputer"],
  previewBotAvatar: [],
  greetingContext: [],
  updateBot: ["bots", "templates"],
  deleteBot: [
    "bots",
    "rooms",
    "projects",
    "inbox",
    "commitments",
    "browserSites",
    "desk",
    "templates",
  ],
  draftRole: [],
  createRoom: ["rooms"],
  updateRoom: ["rooms"],
  deleteRoom: ["rooms"],
  createProject: ["projects"],
  updateProject: ["projects"],
  deleteProject: ["projects"],
  startProjectChat: ["projects", "projectChats"],
  setProjectSettings: ["projects"],
  setProjectTeam: ["projects", "projectChats"],
  changeCommitment: ["commitments", "commitmentHistory"],
  setCommitmentChecks: ["commitments", "commitmentHistory"],
  snoozeCommitment: ["commitments", "commitmentHistory"],
  editCommitment: ["commitments", "commitmentHistory"],
  checkCommitmentNow: ["commitmentChecks"],
  updateInboxThread: ["inbox"],
  restoreInboxThread: ["inbox"],
  setApiKey: ENGINE_ACCESS,
  removeApiKey: ENGINE_ACCESS,
  setCustomProvider: CUSTOM_ACCESS,
  removeCustomProvider: CUSTOM_ACCESS,
  connectMcpServer: ["mcpServers", "templates"],
  connectPlugin: ["plugins", "bots"],
  disconnectPlugin: ["plugins", "bots"],
  listPlugins: [],
  disconnectMcpServer: ["mcpServers", "bots", "templates"],
  setBotServers: ["bots"],
  setBotTool: ["bots"],
  checkSandbox: [],
  setUserMemory: ["userMemory"],
  userMemoryHistory: [],
  restoreUserMemory: ["userMemory"],
  setPersonLimit: ["people"],
  saveSkill: ["skills"],
  previewSkills: [],
  installSkills: ["skills", "bots"],
  deleteSkill: ["skills", "bots"],
  setSkillGlobal: ["skills"],
  setBotSkills: ["bots"],
  testPush: ["notificationHistory"],
  createRunnerPairing: [],
  provisionManagedComputer: ["runners", "managedComputer"],
  removeManagedComputer: ["runners", "managedComputer", "bots", "models"],
  // Bots show the computer they run on by name.
  renameRunner: ["runners", "bots"],
  deleteRunner: ["runners", "bots", "models"],
  uninstallRunner: ["runners", "bots", "models"],
  startEngineLogin: [],
  engineLoginStatus: ENGINE_ACCESS,
  submitEngineLogin: ENGINE_ACCESS,
  installTemplate: ["bots", "skills", "templates"],
  publishTemplate: ["templates", "publishedTemplate"],
  unpublishTemplate: ["templates", "publishedTemplate"],
  setBrowserSiteBots: ["browserSites"],
  forgetBrowserSite: ["browserSites"],
  actOnDeskCard: ["desk"],
  updateDeskCard: ["desk"],
  setNotificationSettings: ["notificationSettings", "notificationHistory"],
  addStandingPermission: ["standingPermissions"],
  updateStandingPermission: ["standingPermissions"],
  deleteStandingPermission: ["standingPermissions"],
} as const satisfies Record<HubMethod, readonly HubResource[]>

/**
 * Whether a socket reconnect re-reads the resource. Account activity can change the `true` ones
 * while the socket is down; the `false` ones are catalogs left to their own `staleTime`.
 */
export const hubResyncOnReconnect = {
  bots: true,
  apiKeys: true,
  customProvider: true,
  mcpServers: true,
  plugins: true,
  connectorCredit: true,
  mcpDirectory: false,
  rooms: true,
  projects: true,
  projectChats: true,
  inbox: true,
  commitments: true,
  commitmentHistory: true,
  commitmentChecks: true,
  skills: true,
  runners: true,
  managedComputer: true,
  // Read on demand while the add-project dialog browses.
  runnerDirs: false,
  templates: true,
  publishedTemplate: true,
  userMemory: true,
  people: true,
  models: false,
  modelFacts: false,
  browserSites: true,
  desk: true,
  notificationSettings: true,
  notificationHistory: true,
  // Polled on its own; a reconnect does not need the vendors asked again.
  planUsage: false,
  standingPermissions: true,
} as const satisfies Record<HubResource, boolean>
