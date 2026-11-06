import type { ApprovalCard } from "@kriyabot/chat/cards"
import type { ToolCallView } from "@kriyabot/chat/tool-calls"
import type { AnswerInput } from "@kriyabot/protocol/bot-socket"

import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"

const CHIP_TEXT: Record<ToolCallView["status"], string> = {
  running: "running",
  ok: "done",
  failed: "failed",
}

/** One tool call, as a small line between bubbles. */
export function ToolChip({ call }: { call: ToolCallView }) {
  return (
    <div className="flex justify-start">
      <span className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs text-muted-foreground">
        <span aria-hidden="true">⚙</span>
        <code>{call.name}</code>
        <span className={call.status === "failed" ? "text-destructive" : undefined}>
          {CHIP_TEXT[call.status]}
        </span>
      </span>
    </div>
  )
}

const CLOSED_TEXT: Record<Exclude<ApprovalCard["state"], "open">, string> = {
  allowed: "Allowed",
  denied: "Denied",
  expired: "Expired",
}

/** An approval card: the bot waits here until Allow, Deny or Always. */
export function ApprovalCardView({
  card,
  onAnswer,
}: {
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
}) {
  return (
    <div className="flex justify-start">
      <div className="grid max-w-[85%] gap-2 rounded-xl border p-3">
        <p className="text-sm">
          Wants to run <code className="font-medium">{card.action}</code>
        </p>
        <code className="max-h-32 overflow-y-auto rounded bg-muted p-2 text-xs break-all">
          {card.detail}
        </code>
        {card.state === "open" ? (
          <div className="flex gap-2">
            <Button size="sm" onClick={() => onAnswer({ cardId: card.id, decision: "allow" })}>
              Allow
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAnswer({ cardId: card.id, decision: "always" })}
            >
              Always
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onAnswer({ cardId: card.id, decision: "deny" })}
            >
              Deny
            </Button>
          </div>
        ) : (
          <Badge variant={card.state === "allowed" ? "secondary" : "outline"}>
            {CLOSED_TEXT[card.state]}
          </Badge>
        )}
      </div>
    </div>
  )
}

/** Shown while the bot works but has not started writing: three dots, plus its live reasoning. */
export function ThinkingBubble({ reasoning }: { reasoning: string }) {
  const lastLine = reasoning.trim().split("\n").at(-1)?.slice(-160) ?? ""

  return (
    <output className="flex justify-start" aria-live="polite">
      <div className="grid max-w-[85%] gap-1 rounded-2xl rounded-bl-sm bg-muted px-4 py-2">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="flex gap-1" aria-hidden="true">
            <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.3s]" />
            <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.15s]" />
            <span className="size-1.5 animate-bounce rounded-full bg-current" />
          </span>
          Thinking…
        </span>
        {lastLine ? (
          <p className="truncate text-xs text-muted-foreground/70 italic">{lastLine}</p>
        ) : null}
      </div>
    </output>
  )
}
