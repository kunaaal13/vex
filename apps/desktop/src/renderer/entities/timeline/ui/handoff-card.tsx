import { Link } from "@tanstack/react-router"
import type { ApprovalCard } from "@vex/core/chat/cards"
import type { AnswerInput } from "@vex/core/rules/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"
import { useState } from "react"

import { haptic } from "@/shared/lib/haptics"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { ExternalLink, GraduationCap, MousePointerClick } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"

const CLOSED_TEXT: Record<Exclude<ApprovalCard["state"], "open">, string> = {
  allowed: "Done",
  denied: "Stopped",
  expired: "Expired",
}

/**
 * A handoff card: the bot has given the user its browser tab (to sign in, or to show it a task)
 * and waits until they press I'm done here or Done in the browser. `openBrowser` returns a fresh
 * Live View link for the card's chat.
 */
export function HandoffCardView({
  card,
  onAnswer,
  openBrowser,
}: {
  card: ApprovalCard
  onAnswer: (input: AnswerInput) => void
  openBrowser?: ((threadId: number) => Promise<string>) | undefined
}) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const open = card.state === "open"
  const teach = card.action === "browser_teach"
  const Icon = teach ? GraduationCap : MousePointerClick

  const openTab = async () => {
    if (!openBrowser) return

    // Opened before the await, so the browser counts it as the click's own window.
    const view = window.open("about:blank", "_blank")

    setOpening(true)
    setError(null)

    try {
      const url = await openBrowser(card.threadId)

      if (view) {
        view.opener = null
        view.location.href = url
      } else {
        setError("Your browser blocked the new window. Allow pop-ups for Vex and try again.")
      }
    } catch (cause) {
      view?.close()
      setError(errorMessage(cause, "Could not open the browser. Try again."))
    } finally {
      setOpening(false)
    }
  }

  return (
    <div className="ml-10">
      <div
        className={cn(
          "grid max-w-xl gap-2.5 rounded-xl border p-3",
          open ? "border-info-edge bg-info-tint" : "border-border",
        )}
      >
        <p className="flex items-center gap-2 text-sm font-medium">
          <Icon
            className={cn("size-4 shrink-0", open ? "text-info" : "text-muted-foreground")}
            aria-hidden="true"
          />
          {teach ? "Show the bot how" : "Take over the browser"}
        </p>
        <p className="text-sm whitespace-pre-wrap">{card.detail}</p>
        {open ? (
          <p className="text-xs text-muted-foreground">
            {teach
              ? "The bot records the pages you open, what you click and what you type. Passwords and codes are hidden."
              : "The bot sees the page when you finish, not what you type."}{" "}
            Press Done in the browser or I'm done when you finish. Sites you sign in to stay signed
            in for this bot; manage them in{" "}
            <Link to="/settings/browser" className={QUIET_LINK}>
              Browser sign-ins
            </Link>
            .
          </p>
        ) : null}
        {open ? (
          <div className="flex flex-wrap gap-2">
            {openBrowser ? (
              <Button size="sm" disabled={opening} onClick={() => void openTab()}>
                <ExternalLink aria-hidden="true" />
                {opening ? "Opening…" : "Open the browser"}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                haptic()
                onAnswer({ cardId: card.id, decision: "allow" })
              }}
            >
              I'm done
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                haptic()
                onAnswer({ cardId: card.id, decision: "deny" })
              }}
            >
              I couldn't do it
            </Button>
          </div>
        ) : null}
        {card.state === "open" ? null : (
          <Badge variant={card.state === "allowed" ? "secondary" : "outline"}>
            {CLOSED_TEXT[card.state]}
          </Badge>
        )}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  )
}
