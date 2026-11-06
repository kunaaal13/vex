import type { ApprovalCard } from "@kriyabot/chat/cards"
import type { AnswerInput } from "@kriyabot/protocol/bot-socket"
import { toolLabel } from "@kriyabot/tools/mcp-catalog"
import { cn } from "cn"
import { Check, ChevronDown, ShieldQuestion, X } from "lucide-react"
import { useState } from "react"

import { Button } from "@/shared/ui/button"

const CLOSED: Record<Exclude<ApprovalCard["state"], "open">, { text: string; tone: string }> = {
  allowed: { text: "Allowed", tone: "text-green" },
  denied: { text: "Denied", tone: "text-ink-3" },
  expired: { text: "Expired", tone: "text-ink-3" },
}

/**
 * An approval card: the bot waits here until Allow, Always or Deny. Once answered it folds to a
 * single line that still opens to what was asked.
 */
export function ApprovalCardView({
  card,
  onAnswer,
}: {
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
}) {
  const [open, setOpen] = useState(false)

  if (card.state !== "open") {
    const closed = CLOSED[card.state]

    return (
      <div className="ml-10 grid max-w-xl">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-mx-1.5 flex w-fit items-center gap-2 rounded-control px-1.5 py-1 text-[12.5px] transition-colors duration-100 hover:bg-hover-2"
        >
          {card.state === "allowed" ? (
            <Check className="size-3.5 text-green" aria-hidden="true" />
          ) : (
            <X className="size-3.5 text-ink-3" aria-hidden="true" />
          )}
          <span className="text-ink-2">
            {toolLabel(card.action)} · <span className={closed.tone}>{closed.text}</span>
          </span>
          <ChevronDown
            className={cn("size-3 text-ink-3 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
        {open ? <Detail text={card.detail} /> : null}
      </div>
    )
  }

  return (
    <div
      className="ml-10 max-w-xl"
      style={{ animation: "fade-up 300ms cubic-bezier(0.23,1,0.32,1) both" }}
    >
      <div className="grid gap-3 rounded-xl bg-surface p-3.5 shadow-card">
        <div className="flex items-start gap-2.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-orange-tint text-orange">
            <ShieldQuestion className="size-4" aria-hidden="true" />
          </span>
          <div className="grid min-w-0 gap-0.5">
            <p className="text-sm font-medium text-ink">
              Allow <span className="font-semibold">{toolLabel(card.action)}</span>?
            </p>
            <p className="text-xs text-ink-3">The bot is waiting for your answer.</p>
          </div>
        </div>
        <Detail text={card.detail} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            className="text-ink-2"
            onClick={() => onAnswer({ cardId: card.id, decision: "deny" })}
          >
            Deny
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onAnswer({ cardId: card.id, decision: "always" })}
          >
            Always allow
          </Button>
          <Button size="sm" onClick={() => onAnswer({ cardId: card.id, decision: "allow" })}>
            Allow once
          </Button>
        </div>
      </div>
    </div>
  )
}

/** What the tool would be called with, in an inset block. */
function Detail({ text }: { text: string }) {
  return (
    <pre className="max-h-64 overflow-auto rounded-lg bg-inset px-3 py-2 font-mono text-[11.5px] leading-[1.6] whitespace-pre-wrap text-ink-2 shadow-hairline [overflow-wrap:anywhere]">
      {text}
    </pre>
  )
}
