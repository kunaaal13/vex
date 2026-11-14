import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import { cn } from "cn"
import { createContext, type ReactNode, use } from "react"

import { ScrollText, Terminal } from "@/shared/ui/icons"

import { BotAvatar } from "./bot-avatar"
import { ServiceLogo } from "./brand-logo"

/**
 * Something a message can tag, written as plain text so every engine reads it: a bot as `@Name`,
 * a skill as `/name`, an MCP server as `#name`. The composer and chat show each as a pill. A CLI
 * bot's own slash command (`command`, from `engine`, as "Claude Code") is offered under `/` too,
 * but goes in as plain text for the CLI to run, never as a pill.
 */
export type Tag =
  | { kind: "bot"; name: string; avatar: BotAvatarKind; detail?: string | undefined }
  | { kind: "skill"; name: string; detail?: string | undefined }
  | { kind: "server"; name: string; url?: string | undefined; detail?: string | undefined }
  | { kind: "command"; name: string; engine: string; detail?: string | undefined }

/** Each kind's leading character in the text. */
export const TAG_PREFIX: Record<Tag["kind"], string> = {
  bot: "@",
  skill: "/",
  server: "#",
  command: "/",
}

/** A tag as text: `@Muse`, `/sourced-research`, `#linear`. */
export const tagToken = (tag: Tag) => `${TAG_PREFIX[tag.kind]}${tag.name}`

/** The tags `@`, `/` and `#` resolve to, by lowercase token. Empty: no pills. */
export const TagsContext = createContext<ReadonlyMap<string, Tag>>(new Map())

/** Tags keyed by lowercase token, for `TagsContext`. */
export function tagMap(tags: readonly Tag[]): ReadonlyMap<string, Tag> {
  return new Map(
    tags.flatMap((tag) => (isPill(tag) ? [[tagToken(tag).toLowerCase(), tag] as const] : [])),
  )
}

/** Whether a tag shows as a pill: all but CLI commands, which stay text. */
export const isPill = (tag: Tag) => tag.kind !== "command"

/** The pill's look: inline text like a link chip, so it sits on the line's baseline. */
const PILL = "mx-px inline rounded-md px-1 py-0.5 font-medium whitespace-nowrap"

const PILL_TONE: Record<Tag["kind"], string> = {
  bot: "bg-brand/12 text-brand",
  skill: "bg-skill/12 text-skill",
  server: "bg-info/12 text-info-foreground",
  command: "bg-muted text-foreground",
}

/** The tag's face: a bot's avatar, a skill's or command's glyph, or the server's logo. */
export function TagIcon({ tag, size = 16 }: { tag: Tag; size?: number }) {
  if (tag.kind === "bot") return <BotAvatar avatar={tag.avatar} size={size} />

  if (tag.kind === "command") {
    return <Terminal aria-hidden="true" style={{ width: size - 2, height: size - 2 }} />
  }

  if (tag.kind === "skill") {
    return <ScrollText aria-hidden="true" style={{ width: size - 2, height: size - 2 }} />
  }

  return <ServiceLogo name={tag.name} url={tag.url} className="size-3.5" />
}

/** A tag as a pill with its face and name; the prefix stays in the text for copying. */
export function TagPill({ tag, className }: { tag: Tag; className?: string }) {
  return (
    <span className={cn(PILL, PILL_TONE[tag.kind], className)} data-tag={tagToken(tag)}>
      <span className="mr-1 inline-grid size-4 -translate-y-px place-items-center align-middle">
        <TagIcon tag={tag} />
      </span>
      <span className="sr-only">{TAG_PREFIX[tag.kind]}</span>
      {tag.name}
    </span>
  )
}

/** A tag token from parsed markdown: a pill when it names a known tag, else the plain text. */
export function MarkdownTag({ token, children }: { token: string; children: ReactNode }) {
  const tag = use(TagsContext).get(token.toLowerCase())

  return tag ? <TagPill tag={tag} /> : <>{children}</>
}
