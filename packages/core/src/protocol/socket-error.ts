import type { SocketErrorCode } from "@vex/core/protocol/bot-socket"

/** Errors a browser can branch on: the message starts with a `SocketErrorCode`. */
export function socketError(code: SocketErrorCode, message: string): Error {
  return new Error(`${code}: ${message}`)
}
