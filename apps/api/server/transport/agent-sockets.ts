type BroadcastMessage = string | ArrayBuffer | ArrayBufferView

interface SessionSocket {
  id: string
  close(code: number, reason: string): void
  send(message: BroadcastMessage): void
}

/** Try each socket independently; signal failure only if nothing was sent. */
export function broadcastToSessionSockets<Socket extends SessionSocket>(
  connections: Iterable<Socket>,
  message: BroadcastMessage,
  ready: (socket: Socket) => boolean,
  without?: string[],
): void {
  let sent = false
  let failed = false

  for (const connection of connections) {
    try {
      if (!ready(connection)) {
        connection.close(1008, "Session ended")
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
