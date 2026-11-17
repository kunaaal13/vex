import type { OpinionPhase, SecondOpinion } from "@vex/core/chat/second-opinion-schema"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"

import { ComposerTray } from "./composer-tray"

/** A phase's status line, from the guest's and the host's names. */
type PhaseText = (guest: string, host: string) => string

/** What each phase says. */
const PHASE_TEXT = {
  guest: (guest) => `${guest} is answering…`,
  host: (_guest, host) => `${host} is responding…`,
  waiting: () => "Your turn: reply, continue or close.",
  closing: () => "Writing the conclusions…",
  closed: () => "Closed.",
} satisfies Record<OpinionPhase, PhaseText>

/**
 * The chat's open second opinion, docked on the composer: who the guest is, the round, what is
 * happening, and Continue / Close. Messages the user sends meanwhile go to the host as usual.
 */
export function SecondOpinionStrip({
  opinion,
  hostName,
  onContinue,
  onClose,
}: {
  opinion: SecondOpinion
  hostName: string
  onContinue: () => void
  onClose: () => void
}) {
  const { guest, phase } = opinion
  const open = phase === "guest" || phase === "host" || phase === "waiting"
  const status = opinion.failed ?? PHASE_TEXT[phase](guest.name, hostName)

  return (
    <ComposerTray label="Second opinion">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <BotAvatar avatar={guest.avatar} size={18} />
        <p className="min-w-0 flex-1">
          <span className="font-medium">Second opinion · {guest.name}</span>
          <span className="text-muted-foreground">
            {" "}
            · {guest.model} · round {opinion.round} of {opinion.maxRounds} · {status}
          </span>
        </p>
        {phase === "waiting" && opinion.canContinue ? (
          <Button variant="outline" size="xs" onClick={onContinue}>
            {opinion.failed ? "Ask again" : "Continue"}
          </Button>
        ) : null}
        {open ? (
          <Button variant="ghost" size="xs" onClick={onClose}>
            Close
          </Button>
        ) : null}
      </div>
    </ComposerTray>
  )
}
