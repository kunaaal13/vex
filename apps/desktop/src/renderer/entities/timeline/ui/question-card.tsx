import type { ApprovalCard } from "@vex/core/chat/cards"
import { MAX_REPLY_LENGTH } from "@vex/core/chat/events"
import type { AnswerInput } from "@vex/core/rules/schema"
import { AskUserInput } from "@vex/core/tools/ask-user"
import { cn } from "cn"
import { useRef, useState } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { haptic } from "@/shared/lib/haptics"
import { Button } from "@/shared/ui/button"
import {
  ArrowUp,
  CircleCheck,
  CornerDownLeft,
  MessageCircleQuestion,
  Pencil,
} from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

import { keysReachCard } from "./card-keys"

/** How a settled question card reads, by its state. */
const CLOSED_TEXT: Record<Exclude<ApprovalCard["state"], "open" | "allowed">, string> = {
  denied: "Skipped",
  expired: "No answer in time",
}

/** One row of the open card: a choice, or the field for the user's own words. */
const ROW =
  "group/choice flex min-h-11 w-full min-w-0 items-center gap-3 px-3.5 py-2 text-left text-sm transition-colors outline-none focus-visible:focus-ring-inset"

/** The number badge in front of a choice. */
const BADGE =
  "grid size-5 shrink-0 place-items-center rounded-md bg-hover font-mono text-2xs text-muted-foreground tabular-nums transition-colors group-hover/choice:bg-foreground group-hover/choice:text-background"

/**
 * An `ask_user` card: the bot waits on one question. A choice (or its number key, while focus is
 * in the oldest open card) answers at once; the last row takes the user's own words; Skip tells the bot to go
 * on. Once settled it folds to one quiet line.
 */
export function QuestionCardView({
  card,
  onAnswer,
  shortcuts = false,
}: {
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
  shortcuts?: boolean | undefined
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [other, setOther] = useState("")

  const parsed = AskUserInput.safeParse(card.input)
  const options = parsed.success ? parsed.data.options : []
  const allowOther = parsed.success ? parsed.data.allowOther : true
  const open = card.state === "open"
  const closedText =
    card.state === "denied" || card.state === "expired" ? CLOSED_TEXT[card.state] : null

  const reply = (text: string) => {
    haptic()
    onAnswer({ cardId: card.id, decision: "allow", reply: text })
  }

  const skip = () => {
    haptic()
    onAnswer({ cardId: card.id, decision: "deny" })
  }

  useEventListener(
    "keydown",
    (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !keysReachCard(cardRef.current)) return

      const option = options[Number(event.key) - 1]

      if (!option) return

      event.preventDefault()
      reply(option.label)
    },
    { enabled: open && shortcuts },
  )

  if (!open) {
    return (
      <div className="ml-10 flex max-w-xl min-w-0 items-center gap-2 text-sm">
        <MessageCircleQuestion
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span className="min-w-0 truncate text-muted-foreground" title={card.detail}>
          {card.detail}
        </span>
        {card.state === "allowed" ? (
          <span className="flex max-w-[50%] min-w-0 shrink-0 items-center gap-1.5 rounded-full bg-hover px-2 py-0.5 text-xs text-foreground">
            <CircleCheck className="size-3 shrink-0 text-success" aria-hidden="true" />
            <span className="truncate">{card.reply ?? "Answered"}</span>
          </span>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">{closedText}</span>
        )}
      </div>
    )
  }

  return (
    <div className="ml-10">
      <div
        ref={cardRef}
        className="max-w-xl overflow-hidden rounded-xl border border-border-light bg-card"
      >
        <div className="flex items-start gap-3 px-3.5 pt-3 pb-2.5">
          <div className="grid min-w-0 flex-1 gap-1">
            <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
              <MessageCircleQuestion className="size-3.5" aria-hidden="true" />
              Question
            </span>
            <p className="text-md leading-snug font-medium whitespace-pre-wrap text-foreground">
              {card.detail}
            </p>
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="-mr-1 shrink-0 text-muted-foreground"
            onClick={skip}
          >
            Skip
          </Button>
        </div>
        <fieldset className="grid divide-y divide-border-light border-t border-border-light">
          <legend className="sr-only">Choices</legend>
          {options.map((option, index) => (
            <button
              key={option.label}
              type="button"
              className={cn(ROW, "cursor-pointer hover:bg-hover")}
              onClick={() => reply(option.label)}
            >
              <span className={BADGE} aria-hidden={!shortcuts}>
                {index + 1}
              </span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-foreground">{option.label}</span>
                {option.detail ? (
                  <span className="text-xs text-muted-foreground">{option.detail}</span>
                ) : null}
              </span>
              <CornerDownLeft
                className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/choice:opacity-100 group-focus-visible/choice:opacity-100"
                aria-hidden="true"
              />
            </button>
          ))}
          {allowOther ? (
            <form
              className={cn(
                ROW,
                "focus-within:bg-hover has-[input:focus-visible]:focus-ring-inset",
              )}
              onSubmit={(event) => {
                event.preventDefault()

                const text = other.trim()

                if (text) reply(text)
              }}
            >
              <span className={cn(BADGE, "group-hover/choice:bg-hover")} aria-hidden="true">
                <Pencil className="size-3" />
              </span>
              <input
                value={other}
                onChange={(event) => setOther(event.target.value)}
                placeholder={options.length > 0 ? "Something else…" : "Type your answer…"}
                aria-label="Your own answer"
                maxLength={MAX_REPLY_LENGTH}
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              <IconTooltip label="Send answer">
                <Button
                  type="submit"
                  size="icon-xs"
                  aria-label="Send answer"
                  disabled={!other.trim()}
                  className="shrink-0 rounded-full"
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
              </IconTooltip>
            </form>
          ) : null}
        </fieldset>
      </div>
    </div>
  )
}
