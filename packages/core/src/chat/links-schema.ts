import { z } from "zod"

import { ThreadId } from "./ids"

/** What a chat can follow: a GitHub pull request or issue, or a Linear issue. */
export const ChatLinkKind = z.enum(["github_pr", "github_issue", "linear_issue"])

export type ChatLinkKind = z.infer<typeof ChatLinkKind>

/** Where the linked item stands: a GitHub pull request is open, draft, merged or closed; a Linear issue may be done. */
export const LinkState = z.enum(["open", "draft", "merged", "closed", "done"])

export type LinkState = z.infer<typeof LinkState>

/** The latest CI result for a pull request's head commit. */
export const CiState = z.enum(["pending", "passing", "failing"])

export type CiState = z.infer<typeof CiState>

/** The newest review that says something: approved, changes requested, or only comments. */
export const ReviewState = z.enum(["approved", "changes_requested", "commented"])

export type ReviewState = z.infer<typeof ReviewState>

/** Who linked the item: the user, or the chat's branch having an open pull request. */
export const LinkSource = z.enum(["user", "branch"])

export type LinkSource = z.infer<typeof LinkSource>

/** A chat's linked pull request or issue, as the chat header's tag shows it. */
export const ChatLink = z.object({
  kind: ChatLinkKind,
  /** `owner/repo#12` or `ENG-123`. */
  ref: z.string(),
  url: z.string(),
  /** A pull request's head branch, when known. */
  branch: z.string().nullable(),
  title: z.string().nullable(),
  state: LinkState,
  /** Null until a CI event or the runner says. */
  ci: CiState.nullable(),
  review: ReviewState.nullable(),
  source: LinkSource,
  /** On a CI failure while the chat is idle, the bot is asked to fix it (pull requests only). */
  autoFix: z.boolean(),
  /** Fix tries since CI last passed; auto-fix stops at `MAX_FIX_ATTEMPTS`. */
  fixAttempts: z.int().nonnegative(),
  updatedAt: z.int(),
})

export type ChatLink = z.infer<typeof ChatLink>

/** Link a chat to a pull request or issue by its web address. */
export const LinkChatInput = z.object({
  threadId: ThreadId,
  url: z.string().trim().min(1).max(500),
})

export type LinkChatInput = z.infer<typeof LinkChatInput>

/** A chat's routing keys, sent by its BotAgent to the user's hub whenever its link changes. */
export const ChatLinkKeysInput = z.object({
  botId: z.int().positive(),
  threadId: ThreadId,
  /** Empty when the chat follows nothing any more. */
  keys: z.array(z.string().min(1).max(300)).max(4),
})

export type ChatLinkKeysInput = z.infer<typeof ChatLinkKeysInput>

/** The keys an event carries, to find the chats that follow its item. */
export const LinkedChatsInput = z.object({ keys: z.array(z.string().min(1).max(300)).max(20) })

export type LinkedChatsInput = z.infer<typeof LinkedChatsInput>

/** One chat that follows an item: which bot, which chat. */
export const LinkedChat = z.object({ botId: z.int().positive(), threadId: ThreadId })

export type LinkedChat = z.infer<typeof LinkedChat>

/** Turn a linked pull request's Auto-fix CI on or off. */
export const SetAutoFixInput = z.object({ threadId: ThreadId, on: z.boolean() })

export type SetAutoFixInput = z.infer<typeof SetAutoFixInput>
