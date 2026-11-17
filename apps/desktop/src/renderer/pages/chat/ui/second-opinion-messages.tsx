import type { ChatMessage } from "@vex/core/chat/messages"
import type { MessageSpeaker } from "@vex/core/chat/second-opinion-schema"
import { memo } from "react"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Users } from "@/shared/ui/icons"
import { Markdown } from "@/shared/ui/markdown"

type GuestSpeaker = Extract<MessageSpeaker, { kind: "guest" }>

/** A second opinion's guest answer: the guest's face and name, marked as a second opinion. */
export const GuestMessage = memo(function GuestMessage({
  message,
  speaker,
}: {
  message: ChatMessage
  speaker: GuestSpeaker
}) {
  return (
    <div className="flex gap-3">
      <BotAvatar avatar={speaker.avatar} size={28} />
      <div className="grid min-w-0 flex-1 gap-1.5 rounded-xl border border-dashed border-border px-3.5 py-2.5">
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{speaker.name}</span>
          <span>· Second opinion</span>
          <span>· {speaker.model}</span>
          <span>· round {speaker.round}</span>
        </p>
        {speaker.question ? (
          <p className="line-clamp-2 text-xs text-muted-foreground">Asked: {speaker.question}</p>
        ) : null}
        <Markdown text={message.text} />
      </div>
    </div>
  )
})

/** What a closed second opinion concluded; it stays in the chat. */
export const ConclusionsMessage = memo(function ConclusionsMessage({
  message,
  guestName,
}: {
  message: ChatMessage
  guestName: string
}) {
  return (
    <section
      aria-label="Conclusions"
      className="ml-10 grid gap-1.5 rounded-xl border border-border bg-foreground/2 px-3.5 py-2.5"
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Users className="size-3.5" aria-hidden="true" />
        <span className="font-medium text-foreground">Conclusions</span>
        <span>· second opinion with {guestName}</span>
      </p>
      <Markdown text={message.text} />
    </section>
  )
})
