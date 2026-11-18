// What a screen reader hears of a reply: one line when it starts and one when it ends. The reply's
// own text streams in at its own pace and is left to be read in place.

import type { ChatMessage } from "@vex/core/chat/messages"
import { useEffect, useRef, useState } from "react"

import { useOnChange } from "@/shared/hooks/use-on-change"

/** The line a bot's reply status earns: speaking when it starts, spoken when it finishes. */
function lineFor(
  next: ChatMessage["status"],
  previous: ChatMessage["status"] | undefined,
  name: string,
): string | null {
  if (next === "streaming" && previous !== "streaming") return `${name} is replying`

  // A failure renders its own alert with the reason; the region stays quiet so it is said once.
  if (previous === "streaming" && next === "done") return `${name} finished replying`

  if (previous === "streaming" && next === "error") return ""

  return null
}

/**
 * Announces a bot's reply as it starts and finishes. Render it in the chat's `main`, mounted with
 * the chat, so the region is in place before there is anything to say. A reply already streaming
 * when the conversation opens has no change left to observe, so its start is written in the commit
 * after the region mounts: both land in the same frame, and whether a screen reader saw the empty
 * region first is unproven.
 */
export function ReplyAnnouncement({
  messages,
  name,
}: {
  messages: readonly ChatMessage[]
  name: string
}) {
  const [said, setSaid] = useState("")
  const latest = messages.findLast((message) => message.role === "assistant")
  const joinedMidReply = useRef(latest?.status === "streaming")

  useOnChange(latest?.status, (next, previous) => {
    if (next === undefined) return

    const line = lineFor(next, previous, name)

    if (line !== null) setSaid(line)
  })

  useEffect(() => {
    if (!joinedMidReply.current) return

    joinedMidReply.current = false
    setSaid(`${name} is replying`)
  }, [name])

  return <output className="sr-only">{said}</output>
}
