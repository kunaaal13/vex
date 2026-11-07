import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"
import { createContext, type ReactNode, use } from "react"

import { BotAvatar } from "./bot-avatar"

/** A bot that can be @mentioned: its name and the face its pill shows. */
export interface Mentionable {
  name: string
  avatar: BotAvatarKind
  /** A short hint beside the name in the @ list, such as its engine. */
  detail?: string | undefined
}

/** The bots `@Name` resolves to, by lowercase name. Empty: no pills. */
export const MentionsContext = createContext<ReadonlyMap<string, Mentionable>>(new Map())

/** Bots keyed by lowercase name, for `MentionsContext`. */
export function mentionMap(bots: readonly Mentionable[]): ReadonlyMap<string, Mentionable> {
  return new Map(bots.map((bot) => [bot.name.toLowerCase(), bot]))
}

/** The pill's look: inline text like a link chip, so it sits on the line's baseline. */
export const MENTION_PILL =
  "mx-px inline rounded-md bg-brand/12 px-1 py-0.5 font-medium whitespace-nowrap text-brand"

/** A bot's name as a pill with its face. */
export function MentionPill({ bot, className }: { bot: Mentionable; className?: string }) {
  return (
    <span className={cn(MENTION_PILL, className)} data-mention={bot.name}>
      <span className="mr-1 inline-grid size-4 -translate-y-px place-items-center align-middle">
        <BotAvatar avatar={bot.avatar} size={16} />
      </span>
      {/* The "@" stays in the text for copying and screen readers, not on screen. */}
      <span className="sr-only">@</span>
      {bot.name}
    </span>
  )
}

/** `@Name` from parsed markdown: a pill when it names a known bot, else the plain text. */
export function MarkdownMention({ name, children }: { name: string; children: ReactNode }) {
  const bot = use(MentionsContext).get(name.toLowerCase())

  return bot ? <MentionPill bot={bot} /> : <>{children}</>
}
