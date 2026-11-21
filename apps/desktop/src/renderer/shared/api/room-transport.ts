import {
  RoomMessage,
  RoomState,
  type RoomPinInput,
  type RoomSendInput,
} from "@vex/core/rooms/schema"
import { AgentClient } from "agents/client"

import { agentSocketTarget, type AgentSocketTarget } from "@/shared/lib/desktop"

import { closeKind, type SocketClose } from "./socket-close"

/** The room events consumed by its live/history hook. */
export interface RoomListener {
  onOpen: () => void
  /** How the socket closed, read like a bot socket's: `lost` reconnects on its own. */
  onClose: (close: SocketClose) => void
  onStateUpdate: (state: RoomState) => void
}

/** Room RPCs and connection ownership, without exposing SDK framing to the hook. */
export interface RoomTransport {
  trail: (afterId: number) => Promise<RoomMessage[]>
  history: (beforeId: number) => Promise<RoomMessage[]>
  historyAfter: (afterId: number) => Promise<RoomMessage[]>
  send: (input: RoomSendInput) => Promise<void>
  pin: (input: RoomPinInput) => Promise<void>
  /** Starts a new handshake now instead of waiting for the SDK's backoff. */
  reconnect: () => void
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

      if (parsed.success) {
        listener.onStateUpdate(parsed.data)

        return
      }

      // A state this build cannot read (a newer server) leaves the room as it was; say where.
      console.warn(
        "Dropped an unreadable room state",
        parsed.error.issues.map((issue) => issue.path.join(".")),
      )
    },
  })

  client.addEventListener("open", listener.onOpen)
  client.addEventListener("close", (event) => listener.onClose(closeKind(event)))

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
    reconnect: () => client.reconnect(),
    close: () => client.close(),
  }
}
