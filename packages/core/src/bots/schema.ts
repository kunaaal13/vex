import { z } from "zod"

import { EngineChoice, EngineFallbacks } from "../engines/status"
import { RunnerEngine } from "../protocol/runner"
import { BotLook } from "./avatars"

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
export type Bot = z.infer<typeof Bot>

/** Up to three example first messages for a bot's empty chat. */
export const StarterPrompts = z.array(z.string().trim().min(1).max(300)).max(3)

export type StarterPrompts = z.infer<typeof StarterPrompts>

export const CreateBotInput = z.object({
  name: z.string().trim().min(1).max(40),
  role: z.string().trim().max(2000),
  avatar: BotLook.optional(),
  model: z.string().min(1).optional(),
  /** CLI placement. Omit for the built-in Vex cloud model, which uses no VM. */
  computer: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("cloud"), engineId: RunnerEngine }),
      z.object({ kind: z.literal("paired"), runnerId: z.string().min(1), engineId: RunnerEngine }),
    ])
    .optional(),
})

export type CreateBotInput = z.infer<typeof CreateBotInput>

export const PreviewBotAvatarInput = CreateBotInput.pick({ name: true, role: true }).extend({
  name: z.string().trim().max(40),
  /** Shorter overall Jev budget for a one-off avatar preview. */
  budgetMs: z.number().int().min(100).max(8000).optional(),
})
export type PreviewBotAvatarInput = z.infer<typeof PreviewBotAvatarInput>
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
