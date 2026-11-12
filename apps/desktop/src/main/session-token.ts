import { clearSecret, readSecret, writeSecret } from "./secure-file"

/** The signed-in session's bearer token, kept as a secret file. */
const SESSION = "session-token"

/**
 * The Kriya session the app signs its requests with. The page never sees it: the main process
 * takes it from sign-in responses and adds it to every request to Kriya. Cached in memory.
 */
export class SessionToken {
  private token: string | null | undefined

  /** The token, or null when signed out. */
  get(): string | null {
    this.token ??= readSecret(SESSION)

    return this.token
  }

  /** Keeps a token Kriya issued (sign-in, or a refreshed session). */
  set(token: string): void {
    if (token === this.token) return

    this.token = token
    writeSecret(SESSION, token)
  }

  /** Forgets the token (sign-out). */
  clear(): void {
    this.token = null
    clearSecret(SESSION)
  }
}
