import type { ApprovalCard } from "@kriyabot/chat/cards"
import type { ToolCallView } from "@kriyabot/chat/tool-calls"
import type { AnswerInput } from "@kriyabot/protocol/bot-socket"
import { toolLabel } from "@kriyabot/tools/mcp-catalog"
import { cn } from "cn"
import { Check, Loader2, ShieldQuestion, Wrench, X } from "lucide-react"

import { Badge } from "./badge"
import { Button } from "./button"

/** Timeline items sit under the bot's text, past its 28px avatar and the 12px gap. */
const INDENT = "ml-10"

/** One tool call, as a small line between messages. */
export function ToolChip({ call }: { call: ToolCallView }) {
  return (
    <div className={INDENT}>
      <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
        <Wrench className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">Used {toolLabel(call.name)}</span>
        {call.status === "running" ? (
          <Loader2 className="size-3 shrink-0 animate-spin" aria-label="running" />
        ) : null}
        {call.status === "ok" ? (
          <Check className="size-3 shrink-0 text-emerald-500" aria-label="done" />
        ) : null}
        {call.status === "failed" ? (
          <X className="size-3 shrink-0 text-destructive" aria-label="failed" />
        ) : null}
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
  const open = card.state === "open"

  return (
    <div className={INDENT}>
      <div
        className={cn(
          "grid max-w-xl gap-2.5 rounded-xl border p-3",
          open ? "border-amber-500/40 bg-amber-500/5" : "opacity-70",
        )}
      >
        <p className="flex items-center gap-2 text-sm">
          <ShieldQuestion className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span className="min-w-0">
            Wants to use <span className="font-medium">{toolLabel(card.action)}</span>
          </span>
        </p>
        <pre className="max-h-64 overflow-auto rounded-md bg-muted px-3 py-2 text-[11px] whitespace-pre-wrap break-all">
          {card.detail}
        </pre>
        {card.state === "open" ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => onAnswer({ cardId: card.id, decision: "allow" })}>
              Allow once
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAnswer({ cardId: card.id, decision: "always" })}
            >
              Always allow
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
    <output className={cn(INDENT, "grid gap-1")} aria-live="polite">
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
    </output>
  )
}
