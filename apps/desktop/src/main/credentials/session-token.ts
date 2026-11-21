import { type BoundToken, decodeBoundToken, encodeBoundToken, tokenFor } from "./bound-token"
import { clearSecret, readSecret, writeSecret } from "./secure-file"

/** The signed-in session's bearer token, kept as a secret file. */
const SESSION = "session-token"

/**
 * The Vex session the app signs its requests with. The page never sees it: the main process
 * takes it from sign-in responses and adds it to requests to Vex. It is saved with the origin that
 * issued it and handed out only for that origin, so pointing the app at another server (`--url`,
 * `VEX_URL`) never sends it there. Cached in memory.
 */
export class SessionToken {
  private bound: BoundToken | null | undefined

  /**
   * @param origin The Vex origin this run talks to; new tokens are bound to it.
   * @param legacyOrigin The origin a token saved before binding was issued by.
   */
  constructor(
    readonly origin: string,
    private readonly legacyOrigin: string,
  ) {}

  private load(): BoundToken | null {
    if (this.bound === undefined) {
      const saved = readSecret(SESSION)

      this.bound = saved === null ? null : decodeBoundToken(saved, this.legacyOrigin)
    }

    return this.bound
  }

  /** The token for this run's origin, or null when signed out (or signed in elsewhere). */
  get(): string | null {
    return tokenFor(this.load(), this.origin)
  }

  /** The token to send to `url`: null unless `url` is on the origin that issued it. */
  getFor(url: string): string | null {
    return tokenFor(this.load(), url)
  }

  /** Keeps a token this run's origin issued (sign-in, or a refreshed session). */
  set(token: string): void {
    const current = this.load()

    if (current?.token === token && current.origin === this.origin) return

    const bound = { origin: this.origin, token }

    writeSecret(SESSION, encodeBoundToken(bound))
    this.bound = bound
  }

  /** Forgets the token (sign-out). */
  clear(): void {
    this.bound = null
    clearSecret(SESSION)
  }

  /** Forget only the session used by a completed request. */
  clearIf(token: string | null): void {
    if (token === null || this.get() !== token) return

    this.clear()
  }
}
