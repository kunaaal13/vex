import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import type { RoomState } from "@kriyabot/protocol/rooms"
import { useAgent } from "agents/react"
import { useCallback, useState } from "react"

import { agentSocketTarget } from "@/shared/lib/desktop"

/** One room, live: its recent log and who is answering, from the RoomAgent's state. */
export function useRoom(userId: string, roomId: number) {
  const [state, setState] = useState<RoomState | null>(null)

  const room = useAgent<RoomState>({
    ...agentSocketTarget(),
    agent: "room-agent",
    name: `${userId}:${roomId}`,
    onStateUpdate: (next) => setState(next),
  })

  /** Posts a message; rejects on failure, which the composer (`useMessageDraft`) shows. */
  const send = useCallback(
    async (
      text: string,
      attachments: readonly AttachmentRef[] = [],
      clientId: string = crypto.randomUUID(),
    ) => {
      await room.call("send", [{ text, clientId, attachments }])
    },
    [room],
  )

  return { state, send }
}
