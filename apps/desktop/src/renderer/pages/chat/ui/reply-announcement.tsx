import type { ChatMessage } from "@vex/core/chat/messages"
import type { TurnTime } from "@vex/core/chat/turn-times"
import { useEffect, useState } from "react"

/** Announces changes in the live turn, regardless of where its text splits into bubbles. */
export function ReplyAnnouncement({
  messages,
  name,
  turn,
}: {
  messages: readonly ChatMessage[]
  name: string
  turn: TurnTime | undefined
}) {
  const [observedTurn, setObservedTurn] = useState<number | null>(null)
  const [mounted, setMounted] = useState(false)

  const running = turn?.endedAt === null
  const reply = messages.findLast(
    (message) => message.turnId === turn?.turnId && message.role === "assistant",
  )

  if (running && observedTurn !== turn.turnId) setObservedTurn(turn.turnId)

  // A chat may open mid-reply. Paint the empty live region before putting text into it.
  useEffect(() => {
    let announcement = 0
    const firstPaint = requestAnimationFrame(() => {
      announcement = requestAnimationFrame(() => setMounted(true))
    })

    return () => {
      cancelAnimationFrame(firstPaint)
      cancelAnimationFrame(announcement)
    }
  }, [])

  let text = ""

  if (mounted && running) text = reply ? `${name} is replying` : "Working"
  else if (mounted && turn && turn.turnId === observedTurn && !turn.failed && reply) {
    text = `${name} finished replying`
  }

  return <output className="sr-only">{text}</output>
}
