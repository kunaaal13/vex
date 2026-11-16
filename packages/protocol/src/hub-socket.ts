import { z } from "zod"

import { BotLook } from "./bot-avatars"
import { EngineChoice, EngineFallbacks } from "./engine-status"

/** Calls a browser makes on its UserHub (`/agents/user-hub/<userId>`). */

export const BotId = z.int().positive()

export type BotId = z.infer<typeof BotId>

/** A bot as the browser sees it. */
export const Bot = z.object({
  id: BotId,
  name: z.string(),
  role: z.string(),
  /** The bot's face (`parseBotLook` reads what the hub stores). */
  avatar: BotLook,
  engineId: z.string(),
  model: z.string(),
  createdAt: z.int(),
  /** MCP servers this bot may use. */
  mcpServerIds: z.array(z.string()),
  /** Single tools switched off on those servers, as `mcpToolKey(serverId, toolName)`. */
  toolsOff: z.array(z.string()),
  /** Skills given to this bot on top of the global ones. */
  skillIds: z.array(z.int()),
  /** For CLI engines: the local runner it runs on, or null for the cloud sandbox. */
  runnerId: z.string().nullable(),
  /**
   * true: the bot only runs where `runnerId` says, so its chats cannot move elsewhere and it
   * cannot join projects on other computers. false: `runnerId` is where new chats start.
   */
  runsOnly: z.boolean().default(false),
  /** Example first messages the chat offers on an empty thread (set by a template; up to 3). */
  starterPrompts: z.array(z.string()),
  /**
   * `vector`: the built-in setup bot every user has (fixed name and look, cannot be deleted).
   * `karta` is the same bot under the name it had before the rename, and is still on the wire
   * from a desktop or runner built then. It is normalised here, so every reader downstream sees
   * one value and none of them has to know the old name.
   */
  kind: z
    .enum(["bot", "vector", "karta"])
    .transform((kind) => (kind === "karta" ? "vector" : kind)),
  /** A cheaper model of the same engine for background work; null: the bot's own model. */
  backgroundModel: z.string().nullable().default(null),
  /**
   * Engines and models a turn moves to, in order, when the main one hits a limit, runs out of
   * credits, loses its sign-in or fails at the provider. Each turn starts on the main one again.
   */
  fallbacks: z.array(EngineChoice).default([]),
  /** Whether background turns (routines, check-ins, webhooks, checks) may use its MCP tools. */
  backgroundMcp: z.boolean().default(true),
  /** Sidebar: sorted to the top of the Bots list. */
  pinned: z.boolean().default(false),
  /** Sidebar: folded into the "Hidden" row; the bot still runs, notifies and shows in Inbox. */
  hidden: z.boolean().default(false),
  /** Sends no notifications; its Inbox items still show. */
  muted: z.boolean().default(false),
  /** Background work (routines, check-ins, webhooks, checks, other bots' tasks) is skipped; chats still run. */
  paused: z.boolean().default(false),
  /** The sidebar section the user filed it under; null: the main Bots list. */
  section: z.string().nullable().default(null),
})

/** The note each run a paused bot skips is logged with. */
export const BOT_PAUSED_NOTE = "The bot was paused."

/** A sidebar section name, as `Bot.section` holds it. */
export const BotSection = z.string().trim().min(1).max(40)

/** One MCP tool on one of the user's servers, as `Bot.toolsOff` lists it. */
export const mcpToolKey = (serverId: string, toolName: string) => `${serverId}/${toolName}`

export type Bot = z.infer<typeof Bot>

/** Up to three example first messages for a bot's empty chat. */
export const StarterPrompts = z.array(z.string().trim().min(1).max(300)).max(3)

export type StarterPrompts = z.infer<typeof StarterPrompts>

export const CreateBotInput = z.object({
  name: z.string().trim().min(1).max(40),
  role: z.string().trim().max(2000),
  avatar: BotLook.optional(),
  model: z.string().min(1).optional(),
  /** Set by the gallery renderer: the install must use this exact face and report collisions. */
  avatarFinal: z.boolean().optional(),
})

export type CreateBotInput = z.infer<typeof CreateBotInput>

export const PreviewBotAvatarInput = CreateBotInput.pick({ name: true, role: true }).extend({
  name: z.string().trim().max(40),
  /** Shorter overall Jev budget for a one-off avatar preview. */
  budgetMs: z.number().int().min(100).max(8000).optional(),
  /** Current clients set this; old clients omit it and must keep preset/detail uniqueness. */
  supportsTint: z.boolean().optional(),
})
export type PreviewBotAvatarInput = z.infer<typeof PreviewBotAvatarInput>

/** The contextual greeting experiment is not active or exposed in settings. */
export const GREETING_JEV_ENABLED: boolean = false

/** A submitted home request, used only if contextual greetings are enabled. */
export const GreetingContextInput = z.object({ text: z.string().trim().min(1).max(2000) })
export type GreetingContextInput = z.infer<typeof GreetingContextInput>

/** A short-lived classification; the request text is not stored with it. */
export const GreetingContext = z.object({
  focus: z.enum(["writing", "planning", "research", "other"]),
  gentle: z.boolean(),
})
export type GreetingContext = z.infer<typeof GreetingContext>

/** Change a bot's look or its brain. `engineId` must be in the engine catalog. */
export const UpdateBotInput = z.object({
  botId: BotId,
  name: z.string().trim().min(1).max(40).optional(),
  role: z.string().trim().max(2000).optional(),
  avatar: BotLook.optional(),
  /** The profile the editor started from; only submitted fields are checked. */
  expectedProfile: Bot.pick({ name: true, role: true, avatar: true }).optional(),
  engineId: z.string().min(1).optional(),
  model: z.string().trim().min(1).max(200).optional(),
  /** null moves a CLI bot back to the cloud sandbox. */
  runnerId: z.string().min(1).nullable().optional(),
  /** true: the bot only runs at its `runnerId` (the cloud when null). */
  runsOnly: z.boolean().optional(),
  /** Routines, check-ins, webhooks and checks run on this model; null: the bot's own. */
  backgroundModel: z.string().trim().min(1).max(200).nullable().optional(),
  /** Replaces the bot's fallbacks; entries matching the main engine and model are dropped. */
  fallbacks: EngineFallbacks.optional(),
  /** false: background turns get none of the bot's MCP tools. */
  backgroundMcp: z.boolean().optional(),
  starterPrompts: StarterPrompts.optional(),
  pinned: z.boolean().optional(),
  hidden: z.boolean().optional(),
  muted: z.boolean().optional(),
  paused: z.boolean().optional(),
  /** null moves the bot back to the main Bots list. */
  section: BotSection.nullable().optional(),
})

export type UpdateBotInput = z.infer<typeof UpdateBotInput>

/** Rough notes about a bot, for "Write with AI" to turn into its role. */
export const DraftRoleInput = z.object({
  name: z.string().trim().max(40),
  notes: z.string().trim().max(2000),
})

export type DraftRoleInput = z.infer<typeof DraftRoleInput>

export const DeleteBotInput = z.object({ botId: BotId })

export type DeleteBotInput = z.infer<typeof DeleteBotInput>

/**
 * Providers a user can bring their own key for. `codex-auth` is `~/.codex/auth.json` after
 * `codex login` (ChatGPT plan), not an API key.
 */
export const ApiKeyProvider = z.enum([
  "anthropic",
  "openai",
  "openrouter",
  "google",
  "typesafe",
  "codex-auth",
  "claude-auth",
])

export type ApiKeyProvider = z.infer<typeof ApiKeyProvider>

export const SetApiKeyInput = z.object({
  provider: ApiKeyProvider,
  key: z.string().trim().min(8).max(20_000),
})

export type SetApiKeyInput = z.infer<typeof SetApiKeyInput>

export const RemoveApiKeyInput = z.object({ provider: ApiKeyProvider })

export type RemoveApiKeyInput = z.infer<typeof RemoveApiKeyInput>

/** What the browser may know about a stored key: never the key itself. */
export const ApiKeySummary = z.object({
  provider: ApiKeyProvider,
  last4: z.string(),
  addedAt: z.int(),
})

export type ApiKeySummary = z.infer<typeof ApiKeySummary>

/**
 * What a model costs on one engine, in USD per million tokens. Subscription engines (Codex,
 * Claude Code) run on the user's plan, so they never carry a per-token price.
 */
export const ModelPrice = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("metered"),
    inputPerM: z.number().nonnegative(),
    outputPerM: z.number().nonnegative(),
    cacheReadPerM: z.number().nonnegative().optional(),
  }),
  z.object({ kind: z.literal("plan"), plan: z.enum(["ChatGPT", "Claude"]) }),
  z.object({ kind: z.literal("unknown") }),
])

export type ModelPrice = z.infer<typeof ModelPrice>

/**
 * Facts about one model on one engine, from models.dev (`@vex/engines/model-facts`). The
 * price comes from the engine's own provider entry, so the same model can differ per engine.
 */
export const ModelFacts = z.object({
  /** Context window, in tokens. */
  context: z.number().nonnegative(),
  /** Longest reply, in tokens. */
  maxOutput: z.number().nonnegative(),
  /** Which file kinds the model reads raw, besides text. */
  input: z.object({
    image: z.boolean(),
    pdf: z.boolean(),
    audio: z.boolean(),
    video: z.boolean(),
  }),
  toolCall: z.boolean(),
  reasoning: z.boolean(),
  /** Reasoning effort levels the model takes, when it lists them. */
  efforts: z.array(z.string()).optional(),
  price: ModelPrice,
})

export type ModelFacts = z.infer<typeof ModelFacts>

/** One model an engine offers, as a picker shows it. */
export const ModelInfo = z.object({
  id: z.string(),
  label: z.string(),
  /** Whether the provider says the model can call tools; undefined when it does not say. */
  toolCalling: z.boolean().optional(),
  /** models.dev facts for this model on this engine; absent when models.dev does not know it. */
  facts: ModelFacts.optional(),
})

export type ModelInfo = z.infer<typeof ModelInfo>

export const ListModelsInput = z.object({ engineId: z.string().min(1) })

export type ListModelsInput = z.infer<typeof ListModelsInput>

/** One model on one engine, to look up its facts (`model` may carry a `[level]` suffix). */
export const ModelFactsInput = z.object({
  engineId: z.string().min(1).max(64),
  model: z.string().min(1).max(300),
})

export type ModelFactsInput = z.infer<typeof ModelFactsInput>

/** A remote MCP server to connect, once per user; bots then opt in per server. */
export const ConnectMcpServerInput = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "Use 1–32 lowercase letters, digits or dashes"),
  url: z.url(),
  /** Optional static bearer token for servers without OAuth. */
  bearerToken: z.string().trim().min(1).max(4000).optional(),
})

export type ConnectMcpServerInput = z.infer<typeof ConnectMcpServerInput>

export const DisconnectMcpServerInput = z.object({ serverId: z.string().min(1) })

export type DisconnectMcpServerInput = z.infer<typeof DisconnectMcpServerInput>

export const McpServerSummary = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  /** The SDK's connection state: `authenticating`, `connecting`, `ready`, `failed`, … */
  state: z.string(),
  /** Set while the server waits for the user to sign in. */
  authUrl: z.string().nullable(),
  error: z.string().nullable(),
  toolCount: z.int().nonnegative(),
  /** The server's tools, for per-bot switches. */
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
})

export type McpServerSummary = z.infer<typeof McpServerSummary>

export const SetBotServersInput = z.object({
  botId: BotId,
  serverIds: z.array(z.string().min(1)).max(50),
})

export type SetBotServersInput = z.infer<typeof SetBotServersInput>

/** A saved browser sign-in, as Settings lists it; its cookies never leave the hub. */
export const BrowserSite = z.object({
  site: z.string(),
  savedAt: z.int(),
  refreshedAt: z.int(),
  /** The bot whose handoff saved it. */
  savedByBotId: z.int(),
  /** Bots whose tabs start signed in to it. */
  botIds: z.array(BotId),
})

export type BrowserSite = z.infer<typeof BrowserSite>

const SiteName = z.string().trim().toLowerCase().min(1).max(253)

export const SetBrowserSiteBotsInput = z.object({
  site: SiteName,
  botIds: z.array(BotId).max(200),
})

export type SetBrowserSiteBotsInput = z.infer<typeof SetBrowserSiteBotsInput>

export const ForgetBrowserSiteInput = z.object({ site: SiteName })

export type ForgetBrowserSiteInput = z.infer<typeof ForgetBrowserSiteInput>

/** DO RPC from a BotAgent: the tab's profile (BrowserProfile JSON) after a handoff on `sites`. */
export const SaveBrowserSitesInput = z.object({
  botId: BotId,
  sites: z.array(SiteName).max(50),
  profile: z.string().max(5_000_000),
})

export type SaveBrowserSitesInput = z.infer<typeof SaveBrowserSitesInput>

/** DO RPC from a BotAgent: a closing tab's state of the sites it was given (BrowserProfile JSON). */
export const RefreshBrowserSitesInput = SaveBrowserSitesInput.omit({ sites: true })

export type RefreshBrowserSitesInput = z.infer<typeof RefreshBrowserSitesInput>

/** Where a user's in-sandbox CLI sign-in stands. The login file itself never leaves the server. */
export const EngineLoginStatus = z.discriminatedUnion("state", [
  z.object({ state: z.literal("none") }),
  z.object({ state: z.literal("pending") }),
  z.object({ state: z.literal("done") }),
  z.object({ state: z.literal("failed"), error: z.string() }),
])

export type EngineLoginStatus = z.infer<typeof EngineLoginStatus>

/** Engines whose CLI sign-in Vex drives in the sandbox. */
export const LoginEngineId = z.enum(["codex", "claude-code"])

export type LoginEngineId = z.infer<typeof LoginEngineId>

export const EngineLoginInput = z.object({ engineId: LoginEngineId })

export type EngineLoginInput = z.infer<typeof EngineLoginInput>

/**
 * Skills a featured server's vendor publishes on GitHub, pinned to the commit they were read at.
 * They are added to the user's library the first time that server connects.
 */
export const McpDirectorySkills = z.object({
  owner: z.string(),
  repo: z.string(),
  /** The full commit SHA the skills were reviewed at. */
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  /** The folder the skills sit under, so copies elsewhere in the repo are not picked up. */
  path: z.string(),
  /** Skill names (their SKILL.md `name`) to install from that folder. */
  names: z.array(z.string()).min(1),
})

export type McpDirectorySkills = z.infer<typeof McpDirectorySkills>

/** A remote MCP server the user can connect from the directory instead of typing its URL. */
export const McpDirectoryEntry = z.object({
  /** Also the connection name: lowercase letters, digits and dashes, like `ConnectMcpServerInput.name`. */
  id: z.string(),
  title: z.string(),
  description: z.string(),
  url: z.url(),
  /** Who runs it: a vendor for featured entries, the registry name for search results. */
  publisher: z.string(),
  /** `oauth`: sign in on connect. `none`: open. `token`: paste a token in the custom form. */
  auth: z.enum(["oauth", "none", "token"]),
  /** For `token` servers: where the user gets one. */
  tokenHint: z.string().optional(),
  /** The directory shelf a featured server sits on; registry results have none. */
  category: z
    .enum([
      "popular",
      "google",
      "developer",
      "productivity",
      "notes",
      "meetings",
      "research",
      "cloudflare",
    ])
    .optional(),
  /** Vendor skills installed with this server; registry results have none. */
  skills: McpDirectorySkills.optional(),
})

export type McpDirectoryEntry = z.infer<typeof McpDirectoryEntry>

export const SearchMcpDirectoryInput = z.object({ query: z.string().trim().min(2).max(60) })

export type SearchMcpDirectoryInput = z.infer<typeof SearchMcpDirectoryInput>

/** Switch one MCP tool on or off for one bot. */
export const SetBotToolInput = z.object({
  botId: BotId,
  serverId: z.string().min(1),
  toolName: z.string().min(1).max(200),
  enabled: z.boolean(),
})

export type SetBotToolInput = z.infer<typeof SetBotToolInput>

/** The one-time code a paste-back sign-in (Claude) shows the user after they approve. */
export const SubmitEngineLoginInput = z.object({
  engineId: LoginEngineId,
  code: z.string().trim().min(4).max(500),
})

export type SubmitEngineLoginInput = z.infer<typeof SubmitEngineLoginInput>

/** A skill in the user's library. `global` skills reach every bot. */
export const Skill = z.object({
  id: z.int(),
  name: z.string(),
  description: z.string(),
  body: z.string(),
  /** Where it was imported from, if anywhere. */
  source: z.string().nullable(),
  global: z.boolean(),
  updatedAt: z.int(),
  /** The commit an installed skill was reviewed at; null for local skills and sites. */
  version: z.string().nullable(),
  /** The digest of an installed skill's files; null once edited here. */
  digest: z.string().nullable(),
  /** Its other files (references, scripts), by path. */
  files: z.array(z.string()),
})

export type Skill = z.infer<typeof Skill>

/** A whole `SKILL.md`, pasted or edited. A skill with the same name is replaced. */
export const SaveSkillInput = z.object({
  markdown: z.string().min(10).max(200_000),
  /** When editing: the skill being replaced (its name may change). */
  id: z.int().optional(),
})

export type SaveSkillInput = z.infer<typeof SaveSkillInput>

/** What the user pasted to add skills: an npx skills add command, a GitHub repo or link, a site. */
export const PreviewSkillsInput = z.object({ input: z.string().trim().min(1).max(1000) })

export type PreviewSkillsInput = z.infer<typeof PreviewSkillsInput>

/** One skill found at a source, for the user to read before installing. */
export const FoundSkillPreview = z.object({
  name: z.string(),
  description: z.string(),
  /** Its instructions (SKILL.md after the frontmatter), as the bot would read them. */
  body: z.string(),
  digest: z.string(),
  /** Its other files, by path, and what was left out (binary or too large). */
  files: z.array(z.string()),
  skipped: z.array(z.string()),
  /** Against the library: not there, the same files already, or a different version. */
  status: z.enum(["new", "installed", "changed"]),
})

export type FoundSkillPreview = z.infer<typeof FoundSkillPreview>

/** What a source holds at one version (a commit; empty for sites). */
export const SkillPreview = z.object({
  source: z.string(),
  version: z.string(),
  skills: z.array(FoundSkillPreview),
})

export type SkillPreview = z.infer<typeof SkillPreview>

/**
 * Install the skills the user ticked, exactly as reviewed: the source is fetched again at `version`
 * and a skill whose digest changed since is not installed.
 */
export const InstallSkillsInput = z.object({
  source: z.string().min(1).max(1000),
  version: z.string().max(80),
  picks: z
    .array(z.object({ name: z.string(), digest: z.string() }))
    .min(1)
    .max(30),
  global: z.boolean(),
})

export type InstallSkillsInput = z.infer<typeof InstallSkillsInput>

export const SkillIdInput = z.object({ id: z.int() })

export type SkillIdInput = z.infer<typeof SkillIdInput>

export const SetSkillGlobalInput = z.object({ id: z.int(), global: z.boolean() })

export type SetSkillGlobalInput = z.infer<typeof SetSkillGlobalInput>

export const SetBotSkillsInput = z.object({ botId: BotId, skillIds: z.array(z.int()).max(200) })

export type SetBotSkillsInput = z.infer<typeof SetBotSkillsInput>

/** USER.md: what every bot knows about the user. */
export const SetUserMemoryInput = z.object({ body: z.string().max(20_000) })

export type SetUserMemoryInput = z.infer<typeof SetUserMemoryInput>

/** A Settings save of USER.md that applies only over the version the editor loaded. */
export const WriteUserMemoryInput = SetUserMemoryInput.extend({
  expectedUpdatedAt: z.int().nullable(),
})

export type WriteUserMemoryInput = z.infer<typeof WriteUserMemoryInput>

/** The hub tells open pages the setup changed elsewhere (Vector made a change): refetch it. */
export const SetupChangedMessage = z.object({ type: z.literal("setup-changed") })

export type SetupChangedMessage = z.infer<typeof SetupChangedMessage>

/** The owner's change to one person's limits: a monthly turn cap (null = none), or turned off. */
export const SetPersonLimitInput = z.object({
  userId: z.string().min(1),
  turnsPerMonth: z.int().min(0).max(1_000_000).nullable().optional(),
  disabled: z.boolean().optional(),
})

export type SetPersonLimitInput = z.infer<typeof SetPersonLimitInput>

/** One person on the instance, as the People page and Vector's people tools see them. */
export interface Person {
  id: string
  name: string
  email: string
  role: "owner" | "admin" | "member" | null
  createdAt: number
  /** Monthly turn cap; null is none. */
  turnsPerMonth: number | null
  /** Turned off by the owner: no sign-in, no turns. */
  disabled: boolean
  /** This month (UTC). */
  turns: number
  inputTokens: number
  outputTokens: number
}
