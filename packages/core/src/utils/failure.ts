import { errorMessage } from "./errors"

/**
 * A failure stated in the app's own words: what kind of trouble it was, one sentence saying what
 * happened, and the one action that can help. Built from a caught value, so a driver error, a
 * stack trace or a vendor's status page never reaches a person. Pure.
 */

/** What kind of trouble stopped a request, as far as the app can tell from the failure. */
export type FailureKind =
  | "network"
  | "busy"
  | "server"
  | "session"
  | "runner"
  | "refused"
  | "unknown"

/** Words and actions for one failure. */
export interface FailureWords {
  kind: FailureKind
  /** One sentence for the person. The caller's own sentence when the failure says nothing more. */
  message: string
  /** The request never landed, so running the same thing again cannot repeat a write. */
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

/** The request never left this computer, so nothing on the server changed. */
const UNREACHED = /failed to fetch|network ?error|fetch failed|econnrefused|enotfound|offline|dns/i

/** The server never answered in time, so the request may have arrived and been carried out. */
const UNANSWERED = /etimedout|timed? ?out|timeout/i

/** The socket broke under the request, which may already have reached the server. */
const CONNECTION_LOST =
  /socket|connection (closed|lost|reset|refused)|websocket|econn(reset|aborted)/i

/** The socket's own reasons for closing: the session is over and only signing in reopens it. */
const SESSION_ENDED = /session (ended|expired)/i

/** The bot's own computer is not connected, so nothing can run until it starts. */
const RUNNER = /runner (is )?(offline|not connected|disconnected)|is offline\. start it with/i

/** The server answered, and said it has no room for the request right now. */
const BUSY = /\b429\b|rate.?limit|too many requests|overloaded/i

const NETWORK_WORDS = "Could not reach Vex. Check your connection, then try again."
const UNANSWERED_WORDS = "Vex stopped answering, so this may not have gone through. Check first."
const BUSY_WORDS = "Vex is handling too much right now. Wait a moment, then try again."
const TIMEOUT_WORDS = "Vex took too long to answer. Try again."
const SERVER_WORDS = "Vex hit an unexpected problem. Try again."
const SESSION_WORDS = "Your session ended. Sign in again to continue."
const RUNNER_WORDS =
  "Your local runner is not connected. Start it on your computer, then try again."

/** `fallback` when it says something, so a refused request never renders an empty line. */
function words(message: string, fallback: string): string {
  return message.trim() || fallback
}

/**
 * The app's words for a caught failure. `fallback` is the caller's sentence naming what failed
 * ("Could not load routines. Try again."); it is used whenever the failure itself is unreadable.
 * Only a failure that never reached the server offers a retry, since every write is an RPC over
 * that transport and a second run could apply it twice.
 */
export function describeFailure(cause: unknown, fallback: string): FailureWords {
  if (cause instanceof SessionExpiredError) {
    return { kind: "session", message: SESSION_WORDS, retry: false, signIn: true }
  }

  if (cause instanceof ApiFailure) {
    if (cause.status === 429)
      return { kind: "busy", message: BUSY_WORDS, retry: true, signIn: false }

    // A server that gave up before reading the request left nothing behind: retrying is safe.
    if (cause.status === 408)
      return { kind: "busy", message: TIMEOUT_WORDS, retry: true, signIn: false }

    if (cause.status >= 500) {
      return { kind: "server", message: SERVER_WORDS, retry: false, signIn: false }
    }

    return { kind: "refused", message: words(cause.message, fallback), retry: false, signIn: false }
  }

  const raw = errorMessage(cause, fallback)

  if (RUNNER.test(raw))
    return { kind: "runner", message: RUNNER_WORDS, retry: false, signIn: false }

  if (BUSY.test(raw)) return { kind: "busy", message: BUSY_WORDS, retry: true, signIn: false }

  if (SESSION_ENDED.test(raw))
    return { kind: "session", message: SESSION_WORDS, retry: false, signIn: true }

  if (UNREACHED.test(raw)) {
    return { kind: "network", message: NETWORK_WORDS, retry: true, signIn: false }
  }

  if (UNANSWERED.test(raw)) {
    return { kind: "network", message: UNANSWERED_WORDS, retry: false, signIn: false }
  }

  if (CONNECTION_LOST.test(raw)) {
    return { kind: "network", message: NETWORK_WORDS, retry: false, signIn: false }
  }

  return { kind: "unknown", message: fallback, retry: false, signIn: false }
}
