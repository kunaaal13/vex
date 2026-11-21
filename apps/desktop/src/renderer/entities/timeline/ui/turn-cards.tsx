import type { ApprovalCard } from "@vex/core/chat/cards"
import { nestSubagentCards, nestSubagentSteps, type ToolCallView } from "@vex/core/chat/tool-calls"
import type { AnswerInput } from "@vex/core/rules/schema"
import type { ReactNode } from "react"

import { ApprovalCardView } from "./timeline-items"

type CardViewProps = Parameters<typeof ApprovalCardView>[0]

/** What a turn's approval cards need to be answered from wherever they are drawn. */
export interface TurnCardsInput {
  cards: readonly ApprovalCard[]
  toolCalls: readonly ToolCallView[]
  answer: (input: AnswerInput) => Promise<void>
  stop: (turnId: number) => Promise<void>
  /** Opens a Live View link for a handoff card. */
  openBrowser: CardViewProps["openBrowser"]
  /** Stores a secret a card asked for. */
  provideSecret: CardViewProps["provideSecret"]
  /** The bot whose turn this is, so a card can link to its settings. */
  botId: CardViewProps["botId"]
}

/** A turn's tool calls and cards, sorted into the rows a timeline draws. */
export interface TurnCards {
  /** Top-level calls, and each CLI subagent's steps by its call id. */
  calls: ReturnType<typeof nestSubagentSteps>
  /** Cards a subagent's step asked (drawn in that subagent's row) and the rest. */
  cards: ReturnType<typeof nestSubagentCards>
  /** One card's view: `nested` when it sits inside a subagent's row. */
  render: (card: ApprovalCard, nested: boolean) => ReactNode
}

/**
 * Sorts a turn's calls and cards the way a chat and a room's live turn both draw them: a card a
 * CLI subagent's step asked sits in that subagent's row, and keys 1–4 answer the oldest open card
 * only, so one press never answers two.
 */
export function turnCards(input: TurnCardsInput): TurnCards {
  const { cards, toolCalls, answer, stop, openBrowser, provideSecret, botId } = input
  const firstOpenCard = cards.find((card) => card.state === "open")

  return {
    calls: nestSubagentSteps(toolCalls),
    cards: nestSubagentCards(cards, toolCalls),
    render: (card, nested) => (
      <ApprovalCardView
        key={`c${card.id}`}
        card={card}
        onAnswer={(value) => void answer(value)}
        onStop={() => void stop(card.turnId)}
        shortcuts={card.id === firstOpenCard?.id}
        openBrowser={openBrowser}
        provideSecret={provideSecret}
        botId={botId}
        nested={nested}
      />
    ),
  }
}
