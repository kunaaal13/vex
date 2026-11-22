type BroadcastMessage = string | ArrayBuffer | ArrayBufferView

interface SessionSocket {
  id: string
  close(code: number, reason: string): void
  send(message: BroadcastMessage): void
}

/** Renewal needs a fresh authenticated upgrade. An ended session needs a new sign-in. */
export type SessionSocketState = "open" | "renew" | "ended"

/** Close an ineligible socket without giving it any more messages. */
export function closeSessionSocket(
  socket: Pick<SessionSocket, "close">,
  state: Exclude<SessionSocketState, "open">,
): void {
  if (state === "renew") socket.close(1012, "Renew session")
  else socket.close(1008, "Session ended")
}

/** Try each socket independently; signal failure only if nothing was sent. */
export function broadcastToSessionSockets<Socket extends SessionSocket>(
  connections: Iterable<Socket>,
  message: BroadcastMessage,
  stateOf: (socket: Socket) => SessionSocketState,
  without?: string[],
): void {
  let sent = false
  let failed = false

  for (const connection of connections) {
    try {
      const state = stateOf(connection)

      if (state !== "open") {
        closeSessionSocket(connection, state)
        continue
      }

      if (!without?.includes(connection.id)) {
        connection.send(message)
        sent = true
      }
    } catch {
      failed = true
    }
  }

  if (failed && !sent) throw new Error("Could not deliver the broadcast")
}

/** Try closing every socket (or every matching one) before reporting any failure. */
export function closeSessionSockets<Socket extends Pick<SessionSocket, "close">>(
  connections: Iterable<Socket>,
  code: number,
  reason: string,
  matches?: (socket: Socket) => boolean,
): void {
  let failed = false

  for (const connection of connections) {
    try {
      if (!matches || matches(connection)) connection.close(code, reason)
    } catch {
      failed = true
    }
  }

  if (failed) throw new Error("Could not close all agent sessions")
}
