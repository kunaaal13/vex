import {
  RoomMessage,
  RoomState,
  type RoomPinInput,
  type RoomSendInput,
} from "@vex/core/protocol/rooms"
import { AgentClient } from "agents/client"

import { agentSocketTarget, type AgentSocketTarget } from "@/shared/lib/desktop"

/** The room events consumed by its live/history hook. */
export interface RoomListener {
  onOpen: () => void
  onClose: () => void
  onStateUpdate: (state: RoomState) => void
}

/** Room RPCs and connection ownership, without exposing SDK framing to the hook. */
export interface RoomTransport {
  trail: (afterId: number) => Promise<RoomMessage[]>
  history: (beforeId: number) => Promise<RoomMessage[]>
  historyAfter: (afterId: number) => Promise<RoomMessage[]>
  send: (input: RoomSendInput) => Promise<void>
  pin: (input: RoomPinInput) => Promise<void>
  close: () => void
}

const Messages = RoomMessage.array()

/** Connects one room using the SDK's state sync, RPC framing, and reconnect lifecycle. */
export function connectRoom(
  name: string,
  listener: RoomListener,
  target: AgentSocketTarget = agentSocketTarget(),
): RoomTransport {
  const client = new AgentClient<RoomState>({
    ...target,
    agent: "room-agent",
    name,
    onStateUpdate: (state) => {
      const parsed = RoomState.safeParse(state)

      if (parsed.success) listener.onStateUpdate(parsed.data)
    },
  })

  client.addEventListener("open", listener.onOpen)
  client.addEventListener("close", listener.onClose)

  return {
    trail: async (afterId) => Messages.parse(await client.call("messageTrail", [{ afterId }])),
    history: async (beforeId) => Messages.parse(await client.call("history", [{ beforeId }])),
    historyAfter: async (afterId) =>
      Messages.parse(await client.call("historyAfter", [{ afterId }])),
    send: async (input) => {
      await client.call("send", [input])
    },
    pin: async (input) => {
      await client.call("pinMessage", [input])
    },
    close: () => client.close(),
  }
}
