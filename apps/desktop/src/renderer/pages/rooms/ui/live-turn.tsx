import type { ApprovalCard } from "@kriyabot/chat/cards"
import { nestSubagentCards, nestSubagentSteps } from "@kriyabot/chat/tool-calls"
import type { Bot } from "@kriyabot/protocol/hub-socket"

import { faceState } from "@/entities/bot"
import { ApprovalCardView, SubagentRun, ThinkingBubble, ToolChip } from "@/entities/timeline"
import { HtmlViews, MessageAttachments } from "@/features/attachments"
import { useBotSecretActions } from "@/shared/api/bot-secrets"
import { useBotThread } from "@/shared/api/bot-thread"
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
  const { messages, cards, toolCalls, reasoning, answer, busy, stop, toolDetail } = useBotThread(
    bot.id,
    threadId,
  )

  const liveView = useLiveView(bot.id)
  const secrets = useBotSecretActions(bot.id)

  const firstOpenCard = cards.find((card) => card.state === "open")
  const nested = nestSubagentSteps(toolCalls)
  // A card a subagent's step asked sits in that subagent's row, under the step.
  const nestedCards = nestSubagentCards(cards, toolCalls)

  const cardView = (card: ApprovalCard, inRow: boolean) => (
    <ApprovalCardView
      key={`c${card.id}`}
      card={card}
      onAnswer={(input) => void answer(input)}
      onStop={() => void stop()}
      shortcuts={card.id === firstOpenCard?.id}
      openBrowser={liveView}
      provideSecret={secrets.provide}
      nested={inRow}
    />
  )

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
  const face = faceState({
    busy,
    waiting,
    runningTool:
      toolCalls.findLast((call) => call.turnId === turnId && call.status === "running")?.name ??
      null,
    streaming: writing,
    failed: false,
    justFinished: false,
    paused: false,
  })

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-3">
        <BotAvatar avatar={bot.avatar} size={28} activity={face} />
        <p className="text-xs font-medium text-muted-foreground">
          {name}
          {waiting ? " · waiting for you" : ""}
        </p>
      </div>
      {items.map((item) => item.node)}
      {busy && !writing && !waiting ? <ThinkingBubble reasoning={reasoning} /> : null}
      {!busy ? <ThinkingBubble reasoning="" /> : null}
    </div>
  )
}
