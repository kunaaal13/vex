import type { RoomState } from "@kriyabot/protocol/rooms"
import { errorMessage } from "@kriyabot/shared/errors"
import { useAgent } from "agents/react"
import { useCallback, useState } from "react"

/** One room, live: its recent log and who is answering, from the RoomAgent's state. */
export function useRoom(userId: string, roomId: number) {
  const [state, setState] = useState<RoomState | null>(null)
  const [error, setError] = useState<string | null>(null)

  const room = useAgent<RoomState>({
    agent: "room-agent",
    name: `${userId}:${roomId}`,
    onStateUpdate: (next) => setState(next),
  })

  const send = useCallback(
    async (text: string) => {
      setError(null)

      try {
        await room.call("send", [{ text, clientId: crypto.randomUUID() }])
      } catch (cause) {
        setError(errorMessage(cause, "Could not send"))
      }
    },
    [room],
  )

  return { state, error, send }
}
