import type { ApprovalCard } from "@kriyabot/chat/cards"
import type { AnswerInput } from "@kriyabot/protocol/bot-socket"
import { MAX_REPLY_LENGTH } from "@kriyabot/protocol/event-log"
import { AskUserInput } from "@kriyabot/tools/ask-user"
import { cn } from "cn"
import { useRef, useState } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { haptic } from "@/shared/lib/haptics"
import { Button } from "@/shared/ui/button"
import { ArrowUp, MessageCircleQuestion } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Kbd } from "@/shared/ui/kbd"
import { IconTooltip } from "@/shared/ui/tooltip"

import { keysReachCard } from "./card-keys"

/** How a settled question card reads, by its state. */
const CLOSED_TEXT: Record<Exclude<ApprovalCard["state"], "open" | "allowed">, string> = {
  denied: "You skipped this question.",
  expired: "Nobody answered in time.",
}

/**
 * An `ask_user` card: the bot waits on one question. A choice (or its number key, on the oldest
 * open card) answers at once; the field takes the user's own words; Skip tells the bot to go on.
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

  return (
    <div className="ml-10">
      <div
        ref={cardRef}
        className={cn(
          "grid max-w-xl gap-3 rounded-xl border p-3",
          open ? "border-primary/30 bg-primary/5" : "opacity-80",
        )}
      >
        <p className="flex items-start gap-2 text-sm">
          <MessageCircleQuestion
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span className="min-w-0 font-medium whitespace-pre-wrap">{card.detail}</span>
        </p>
        {open ? (
          <fieldset className="grid gap-1.5">
            <legend className="sr-only">Choices</legend>
            {options.map((option, index) => (
              <Button
                key={option.label}
                type="button"
                variant="outline"
                className="h-auto justify-start gap-3 px-3 py-2 text-left font-normal whitespace-normal"
                onClick={() => reply(option.label)}
              >
                {shortcuts ? <Kbd className="shrink-0">{index + 1}</Kbd> : null}
                <span className="grid min-w-0 gap-0.5">
                  <span>{option.label}</span>
                  {option.detail ? (
                    <span className="text-xs text-muted-foreground">{option.detail}</span>
                  ) : null}
                </span>
              </Button>
            ))}
          </fieldset>
        ) : null}
        {open && allowOther ? (
          <form
            className="flex items-center gap-2"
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
            <IconTooltip label="Send answer">
              <Button
                type="submit"
                size="icon-sm"
                aria-label="Send answer"
                disabled={!other.trim()}
                className="shrink-0 rounded-full"
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            </IconTooltip>
          </form>
        ) : null}
        {open ? (
          <div>
            <Button type="button" size="sm" variant="ghost" onClick={skip}>
              Skip
            </Button>
          </div>
        ) : null}
        {card.state === "allowed" ? (
          <p className="text-sm text-muted-foreground">
            You answered: <span className="text-foreground">{card.reply ?? "—"}</span>
          </p>
        ) : null}
        {card.state === "denied" || card.state === "expired" ? (
          <p className="text-sm text-muted-foreground">{CLOSED_TEXT[card.state]}</p>
        ) : null}
      </div>
    </div>
  )
}
