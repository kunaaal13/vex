import type { Bot } from "@vex/core/bots/schema"

import {
  GitCompare,
  MessageSquarePlus,
  Paperclip,
  Settings,
  SideChat,
  Users,
} from "@/shared/ui/icons"
import type { SlashAction } from "@/shared/ui/prompt-editor"

/** What a chat's `/` list can offer, and what each choice does. */
export interface ChatSlashInput {
  bot: Bot
  /** Why the bot takes no files (null when it does), and what it takes. */
  attach: { reason: string | null; hint: string | null | undefined }
  /** Where the chat's changes are, when it changed files: the project's name, or Home. */
  changesIn: string | null
  /** A second opinion can start: a bot (not Vector) with none running. */
  canAskGuest: boolean
  /** A finished turn exists to fork a side chat from. */
  canFork: boolean
  startChat: () => void
  openPicker: () => void
  reviewChanges: () => void
  /** Opens the second-opinion dialog on the question typed so far. */
  askGuest: (question: string) => void
  openSideChat: () => void
  openSettings: () => void
}

/** What `/` can do in a chat, besides skills and the CLI's commands. */
export function chatSlashActions(input: ChatSlashInput): SlashAction[] {
  const { bot, attach, changesIn, canAskGuest, canFork } = input
  const actions: SlashAction[] = [
    {
      id: "new-chat",
      label: "New chat",
      detail: `Start fresh with ${bot.name}`,
      icon: MessageSquarePlus,
      keywords: "clear reset start",
      run: input.startChat,
    },
  ]

  if (attach.reason === null) {
    actions.push({
      id: "attach",
      label: "Attach files",
      detail: attach.hint ?? "Images, PDFs and text",
      icon: Paperclip,
      keywords: "upload file image",
      run: input.openPicker,
    })
  }

  if (changesIn !== null) {
    actions.push({
      id: "changes",
      label: "Review changes",
      detail: `What this chat changed in ${changesIn}`,
      icon: GitCompare,
      keywords: "diff files",
      run: input.reviewChanges,
    })
  }

  if (canAskGuest) {
    actions.push({
      id: "second-opinion",
      label: "Second opinion",
      detail: "Bring in another bot or model as a read-only guest",
      icon: Users,
      keywords: "review guest compare consult",
      // What is typed so far is the question, without the slash command that picked this.
      run: input.askGuest,
    })
  }

  if (canFork) {
    actions.push({
      id: "side-chat",
      label: "Side chat",
      detail: "Ask on the side while this chat keeps going · /btw",
      icon: SideChat,
      keywords: "btw aside fork question",
      run: input.openSideChat,
    })
  }

  actions.push({
    id: "settings",
    label: "Bot settings",
    detail: "Engine, permissions, skills and memory",
    icon: Settings,
    keywords: "configure",
    run: input.openSettings,
  })

  return actions
}
