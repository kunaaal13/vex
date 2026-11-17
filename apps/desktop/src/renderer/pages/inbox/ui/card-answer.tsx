import { isHandoffTool } from "@vex/core/browser/browser-catalog"
import { approveLabel } from "@vex/core/chat/call-preview"
import type { AnswerInput } from "@vex/core/protocol/bot-socket"
import { MAX_REPLY_LENGTH } from "@vex/core/protocol/event-log"
import type { InboxCard } from "@vex/core/protocol/inbox"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import { useState } from "react"

import { CallPreviewView } from "@/entities/timeline"
import { Button } from "@/shared/ui/button"
import { ArrowUp } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { IconTooltip } from "@/shared/ui/tooltip"

/**
 * A waiting card answered from the Inbox, under its row: a call shows what it would do with
 * Approve and Not now; a question shows its choices, a field for the user's own words and Skip.
 * Handoff and secret cards need their chat, so they show nothing here.
 */
export function CardAnswer({
  card,
  busy,
  onAnswer,
}: {
  card: InboxCard
  busy: boolean
  onAnswer: (input: AnswerInput) => void
}) {
  if (card.action === ASK_USER.name) {
    return <QuestionAnswer card={card} busy={busy} onAnswer={onAnswer} />
  }

  if (isHandoffTool(card.action) || card.action === REQUEST_SECRET.name) return null

  return (
    <div className="grid gap-2">
      {card.preview ? <CallPreviewView preview={card.preview} /> : null}
      {card.preview ? null : (
        <pre className="max-h-40 overflow-auto rounded-lg bg-chat-code-surface px-3 py-2 font-mono text-2xs break-all whitespace-pre-wrap">
          {card.detail}
        </pre>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => onAnswer({ cardId: card.id, decision: "allow" })}
        >
          {approveLabel(card.preview)}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onAnswer({ cardId: card.id, decision: "deny" })}
        >
          Not now
        </Button>
      </div>
    </div>
  )
}

/** A question's choices, the user's own answer (when the bot allows one) and Skip. */
function QuestionAnswer({
  card,
  busy,
  onAnswer,
}: {
  card: InboxCard
  busy: boolean
  onAnswer: (input: AnswerInput) => void
}) {
  const [other, setOther] = useState("")

  const options = card.choices?.options ?? []
  const allowOther = card.choices?.allowOther ?? true

  const reply = (text: string) => onAnswer({ cardId: card.id, decision: "allow", reply: text })

  return (
    <div className="grid gap-2">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Choices</legend>
        {options.map((option) => (
          <Button
            key={option.label}
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => reply(option.label)}
          >
            {option.label}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onAnswer({ cardId: card.id, decision: "deny" })}
        >
          Skip
        </Button>
      </fieldset>
      {allowOther ? (
        <form
          className="flex max-w-md items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()

            const text = other.trim()

            if (text) reply(text)
          }}
        >
          <Input
            value={other}
            onChange={(event) => setOther(event.target.value)}
            placeholder="Or type your own answer…"
            aria-label="Your own answer"
            maxLength={MAX_REPLY_LENGTH}
            className="h-8"
          />
          <IconTooltip label="Answer">
            <Button
              type="submit"
              size="icon-sm"
              aria-label="Answer"
              disabled={busy || !other.trim()}
              className="shrink-0 rounded-full"
            >
              <ArrowUp aria-hidden="true" />
            </Button>
          </IconTooltip>
        </form>
      ) : null}
    </div>
  )
}
