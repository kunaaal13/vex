import { Link } from "@tanstack/react-router"
import type { ApprovalCard } from "@vex/core/chat/cards"
import { type ConnectAppBlock, ConnectAppCardInput } from "@vex/core/plugins/schema"
import type { AnswerInput } from "@vex/core/rules/schema"
import { describeFailure } from "@vex/core/utils/failure"
import { useState } from "react"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { Button } from "@/shared/ui/button"
import { ExternalLink } from "@/shared/ui/icons"

const STATUS = {
  allowed: "Connected",
  denied: "Skipped",
  expired: "Expired",
}

const BLOCK_REASON: Record<ConnectAppBlock, string> = {
  connection_required: "Finish connecting the app before you continue.",
  access_changed: "App access changed. Skip this request and try again.",
}

/** Keeps the chat open while sign-in runs in a separate tab. */
export function ConnectAppCard({
  botId,
  card,
  onAnswer,
}: {
  botId: number
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
}) {
  const bot = useBotCommands(botId)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = ConnectAppCardInput.safeParse(card.input)

  if (!input.success) return null

  async function continueChat() {
    setChecking(true)
    setError(null)

    try {
      const blocked = await bot.call<ConnectAppBlock | undefined>("answer", [
        { cardId: card.id, decision: "allow" },
      ])

      if (blocked) setError(BLOCK_REASON[blocked])
    } catch (cause) {
      setError(describeFailure(cause, "Could not check the connection. Try again.").message)
    } finally {
      setChecking(false)
    }
  }

  if (card.state !== "open") {
    return (
      <p className="flex flex-wrap gap-2 pl-10 text-sm text-muted-foreground">
        <span>{card.detail}</span>
        <span>{STATUS[card.state]}</span>
      </p>
    )
  }

  return (
    <section
      aria-label={card.detail}
      className="ml-10 grid max-w-xl gap-2 rounded-xl border border-border-light bg-card p-3"
    >
      <p className="text-sm font-medium">{card.detail}</p>
      <p className="text-xs text-muted-foreground">Sign in, then return here to continue.</p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          className="min-h-11"
          render={
            <Link
              to="/settings/mcp"
              search={{ toolkit: input.data.toolkit }}
              target="_blank"
              rel="noopener"
            />
          }
        >
          Open Plugins <ExternalLink aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          className="min-h-11"
          variant="outline"
          disabled={checking}
          onClick={() => void continueChat()}
        >
          {checking ? "Checking…" : "Continue"}
        </Button>
        <Button
          size="sm"
          className="min-h-11"
          variant="ghost"
          onClick={() => onAnswer({ cardId: card.id, decision: "deny" })}
        >
          Skip
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
