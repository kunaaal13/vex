import { clearSecret, readSecret, writeSecret } from "./secure-file"

/** The signed-in session's bearer token, kept as a secret file. */
const SESSION = "session-token"

/**
 * The Vex session the app signs its requests with. The page never sees it: the main process
 * takes it from sign-in responses and adds it to every request to Vex. Cached in memory.
 */
export class SessionToken {
  private token: string | null | undefined

  /** The token, or null when signed out. */
  get(): string | null {
    if (this.token === undefined) this.token = readSecret(SESSION)

    return this.token
  }

  /** Keeps a token Vex issued (sign-in, or a refreshed session). */
  set(token: string): void {
    if (token === this.token) return

    writeSecret(SESSION, token)
    this.token = token
  }

  /** Forgets the token (sign-out). */
  clear(): void {
    this.token = null
    clearSecret(SESSION)
  }

  /** Forget only the session used by a completed request. */
  clearIf(token: string | null): void {
    if (token === null || this.token !== token) return

    this.clear()
  }
}
