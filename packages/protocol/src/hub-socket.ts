import { z } from "zod"

import { BotAvatarKind } from "./bot-avatars"

/** Calls a browser makes on its UserHub (`/agents/user-hub/<userId>`). */

export const BotId = z.int().positive()

export type BotId = z.infer<typeof BotId>

/** A bot as the browser sees it. */
export const Bot = z.object({
  id: BotId,
  name: z.string(),
  role: z.string(),
  avatar: BotAvatarKind,
  engineId: z.string(),
  model: z.string(),
  createdAt: z.int(),
})

export type Bot = z.infer<typeof Bot>

export const CreateBotInput = z.object({
  name: z.string().trim().min(1).max(40),
  role: z.string().trim().max(2000),
  avatar: BotAvatarKind.optional(),
  model: z.string().min(1).optional(),
})

export type CreateBotInput = z.infer<typeof CreateBotInput>

export const DeleteBotInput = z.object({ botId: BotId })

export type DeleteBotInput = z.infer<typeof DeleteBotInput>
