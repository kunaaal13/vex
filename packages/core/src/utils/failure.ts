import { errorMessage } from "./errors"

/**
 * A failure stated in the app's own words: what kind of trouble it was, one sentence saying what
 * happened, and the one action that can help. Built from a caught value, so a driver error, a
 * stack trace or a vendor's status page never reaches a person. Pure.
 */

/** What kind of trouble stopped a request, as far as the app can tell from the failure. */
export type FailureKind = "network" | "busy" | "server" | "session" | "refused" | "unknown"

/** Words and actions for one failure. */
export interface FailureWords {
  kind: FailureKind
  /** One sentence for the person. The caller's own sentence when the failure says nothing more. */
  message: string
  /** The request never landed, so running the same thing again is worth offering. */
  retry: boolean
  /** The way out is signing in again. */
  signIn: boolean
}

/** A refused HTTP request, with the status that explains it and the API's words when it gave any. */
export class ApiFailure extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = "ApiFailure"
    this.status = status
  }
}

/** The session ended mid-use: signing in again is the only way forward. */
export class SessionExpiredError extends Error {
  /** The page to come back to once the sign-in finishes. */
  readonly returnTo: string

  constructor(returnTo: string) {
    super("Your session ended. Sign in again to continue.")
    this.name = "SessionExpiredError"
    this.returnTo = returnTo
  }
}

/** The transport never reached a server: a dropped connection, a refused socket, a timeout. */
const NETWORK =
  /failed to fetch|network ?error|fetch failed|econn(reset|refused|aborted)|enotfound|etimedout|timed? ?out|socket|offline|connection (closed|lost|reset|refused)|websocket/i

/** The server answered, and said it has no room for the request right now. */
const BUSY = /\b429\b|rate.?limit|too many requests|overloaded/i

const NETWORK_WORDS = "Could not reach Vex. Check your connection, then try again."
const BUSY_WORDS = "Vex is handling too much right now. Wait a moment, then try again."
const SERVER_WORDS = "Vex hit an unexpected problem. Try again."
const SESSION_WORDS = "Your session ended. Sign in again to continue."

/** `fallback` when it says something, so a refused request never renders an empty line. */
function words(message: string, fallback: string): string {
  return message.trim() || fallback
}

/**
 * The app's words for a caught failure. `fallback` is the caller's sentence naming what failed
 * ("Could not load routines. Try again."); it is used whenever the failure itself is unreadable.
 * Only a failure that never landed offers a retry, so retrying cannot repeat an effect.
 */
export function describeFailure(cause: unknown, fallback: string): FailureWords {
  if (cause instanceof SessionExpiredError) {
    return { kind: "session", message: SESSION_WORDS, retry: false, signIn: true }
  }

  if (cause instanceof ApiFailure) {
    if (cause.status === 429)
      return { kind: "busy", message: BUSY_WORDS, retry: true, signIn: false }

    if (cause.status >= 500) {
      return { kind: "server", message: SERVER_WORDS, retry: true, signIn: false }
    }

    return { kind: "refused", message: words(cause.message, fallback), retry: false, signIn: false }
  }

  const raw = errorMessage(cause, fallback)

  if (BUSY.test(raw)) return { kind: "busy", message: BUSY_WORDS, retry: true, signIn: false }

  if (NETWORK.test(raw)) {
    return { kind: "network", message: NETWORK_WORDS, retry: true, signIn: false }
  }

  return { kind: "unknown", message: fallback, retry: false, signIn: false }
}
