import type { Bot } from "@vex/core/bots/schema"

import { useBotThread } from "@/entities/thread"
import { SubagentRun, ThinkingBubble, ToolChip, turnCards } from "@/entities/timeline"
import { HtmlViews, MessageAttachments } from "@/features/attachments"
import { useBotSecretActions } from "@/shared/api/bot-secrets"
import { useLiveView } from "@/shared/api/live-view"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Markdown } from "@/shared/ui/markdown"
import type { Tag } from "@/shared/ui/tag"

/**
 * The member answering right now, live from its own room chat: the reply as it streams, its tool
 * calls, and its approval cards, answered here. The finished reply then joins the room log.
 */
export function LiveTurn({
  bot,
  name,
  threadId,
  tags,
}: {
  bot: Bot
  name: string
  threadId: number
  /** The room's bots, skills and servers, so their tags in the reply show as pills. */
  tags: readonly Tag[]
}) {
  const { messages, cards, toolCalls, reasoning, answer, busy, error, stop, toolDetail } =
    useBotThread(bot.id, threadId)

  const liveView = useLiveView(bot.id)
  const secrets = useBotSecretActions(bot.id)

  const {
    calls: nested,
    cards: nestedCards,
    render: cardView,
  } = turnCards({
    cards,
    toolCalls,
    answer,
    stop,
    openBrowser: liveView,
    provideSecret: secrets.provide,
    botId: bot.id,
  })

  const turnId = Math.max(
    0,
    ...messages.map((message) => message.turnId),
    ...toolCalls.map((call) => call.turnId),
    ...cards.map((card) => card.turnId),
  )

  // Until the member's turn has started, its chat still shows the last one: wait for it.
  const items = busy
    ? [
        ...messages.flatMap((message) =>
          message.turnId === turnId && message.role === "assistant"
            ? [
                {
                  seq: message.firstSeq,
                  node: (
                    <div key={`m${message.firstSeq}`} className="ml-10 min-w-0">
                      <Markdown
                        text={message.text}
                        streaming={message.status === "streaming"}
                        tags={tags}
                      />
                    </div>
                  ),
                },
              ]
            : [],
        ),
        ...nested.top.flatMap((call) => {
          if (call.turnId !== turnId) return []

          const row = call.subagent ? (
            <SubagentRun
              key={`t${call.callId}`}
              call={call}
              steps={nested.steps}
              loadDetail={toolDetail}
              cards={nestedCards.inside}
              renderCard={(card) => cardView(card, true)}
            />
          ) : (
            <ToolChip key={`t${call.callId}`} call={call} loadDetail={toolDetail} />
          )

          const shown = [{ seq: call.firstSeq, node: row }]

          if (call.files.length > 0)
            shown.push({
              seq: call.firstSeq + 0.1,
              node: (
                <MessageAttachments
                  key={`f${call.callId}`}
                  attachments={call.files}
                  className="ml-10"
                />
              ),
            })

          if (call.view !== null)
            shown.push({
              seq: call.firstSeq + 0.2,
              node: (
                <HtmlViews
                  key={`g${call.callId}`}
                  views={call.view ? [call.view] : []}
                  className="ml-10"
                />
              ),
            })

          return shown
        }),
        ...nestedCards.top.flatMap((card) =>
          card.turnId === turnId ? [{ seq: card.openedSeq, node: cardView(card, false) }] : [],
        ),
      ].toSorted((a, b) => a.seq - b.seq)
    : []

  const writing = messages.at(-1)?.turnId === turnId && messages.at(-1)?.status === "streaming"
  const waiting = cards.some((card) => card.turnId === turnId && card.state === "open")
  const thinking = busy && !writing && !waiting

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-3">
        <BotAvatar avatar={bot.avatar} size={28} />
        <p className="text-xs font-medium text-muted-foreground">
          {name}
          {waiting ? " · waiting for you" : ""}
        </p>
      </div>
      {items.map((item) => item.node)}
      {error ? (
        <p className="ml-10 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <output className="sr-only">{thinking ? "Working" : ""}</output>
      {thinking ? <ThinkingBubble reasoning={reasoning} /> : null}
      {!busy ? <ThinkingBubble reasoning="" /> : null}
    </div>
  )
}
