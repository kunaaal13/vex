import { z } from "zod"

import { BotId } from "../bots/schema"
import { ThreadId } from "../chat/ids"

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

/** A frame of a chat's browser tab (the Agent's screen); null `frame` means the tab closed. */
export const BrowserScreen = z.object({
  threadId: ThreadId,
  /** A JPEG, base64. */
  frame: z.string().nullable(),
  url: z.string(),
  at: z.int(),
})

export type BrowserScreen = z.infer<typeof BrowserScreen>
export const ScreenInput = z.object({ threadId: ThreadId })

export type ScreenInput = z.infer<typeof ScreenInput>
