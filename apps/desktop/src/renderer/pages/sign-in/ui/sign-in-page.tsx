import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"

import { collectHandoff, handoffChallenge, newHandoffNonce } from "@/shared/auth/auth-client"
import { useRunOnce } from "@/shared/hooks/use-run-once"
import { desktopBridge } from "@/shared/lib/desktop"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"

const HANDOFF_WAIT_MS = 10 * 60_000
const HANDOFF_KEY = "vex-sign-in-handoff"
const HANDOFF_TIME_KEY = "vex-sign-in-handoff-time"
const HANDOFF_VERIFIER_KEY = "vex-sign-in-handoff-verifier"
const HANDOFF_REDIRECT_KEY = "vex-sign-in-redirect"

const RedirectPath = z
  .string()
  .regex(/^\/(?![/\\])/)
  .catch("/")

/** Forgets the handoff kept across the browser round-trip. */
function clearHandoffState(): void {
  sessionStorage.removeItem(HANDOFF_KEY)
  sessionStorage.removeItem(HANDOFF_TIME_KEY)
  sessionStorage.removeItem(HANDOFF_VERIFIER_KEY)
  sessionStorage.removeItem(HANDOFF_REDIRECT_KEY)
}

/**
 * Opens WorkOS sign-in in the system browser, through the app rather than a popup, so the page
 * learns whether a browser actually opened. The return link must carry the app's nonce.
 */
async function openSignIn(nonce: string, challenge: string): Promise<boolean> {
  const bridge = desktopBridge()

  if (!bridge) return false

  return bridge
    .openExternal(
      `${bridge.apiOrigin}/desktop/workos?handoff=${encodeURIComponent(nonce)}&challenge=${encodeURIComponent(challenge)}`,
    )
    .catch(() => false)
}

/**
 * Where a browser's sign-in starts: this page's own origin, because the same Worker serves the page
 * and the API, so its hosted sign-in sets the session cookie where both will read it.
 */
export function browserSignInUrl(redirectTo: string | undefined): string {
  const url = new URL("/sign-in", window.location.origin)

  url.searchParams.set("redirect", RedirectPath.parse(redirectTo))

  return url.toString()
}

export function SignInPage({
  redirectTo,
  ticket,
  handoffNonce,
  failedSignIn,
}: {
  redirectTo: string | undefined
  /** The verifier-bound ticket a browser sign-in handed back. */
  ticket?: string | undefined
  handoffNonce?: string | undefined
  /** The browser reported that the sign-in did not finish. */
  failedSignIn?: boolean | undefined
}) {
  const navigate = useNavigate()

  const primary = useRef<HTMLButtonElement>(null)

  const [error, setError] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(Boolean(ticket))
  const [handoff, setHandoff] = useState(false)
  // Retires an in-flight attempt on cancel or timeout so the old one cannot write state.
  const handoffGeneration = useRef(0)

  // The screen has one action, so it starts with focus on it.
  useEffect(() => {
    primary.current?.focus()
  }, [])

  useEffect(() => {
    if (!handoff) return undefined

    const timer = setTimeout(() => {
      handoffGeneration.current++
      clearHandoffState()
      setHandoff(false)
      // The wait ended on its own, so say so: a silent reset reads as a dead button.
      setError("That sign-in took too long. Try again.")
    }, HANDOFF_WAIT_MS)

    return () => clearTimeout(timer)
  }, [handoff])

  useRunOnce(() => {
    if (!ticket && !failedSignIn) return

    const pending = sessionStorage.getItem(HANDOFF_KEY)
    const startedAt = Number(sessionStorage.getItem(HANDOFF_TIME_KEY))
    const verifier = sessionStorage.getItem(HANDOFF_VERIFIER_KEY)
    const valid =
      handoffNonce &&
      handoffNonce === pending &&
      verifier &&
      startedAt > 0 &&
      Date.now() - startedAt >= 0 &&
      Date.now() - startedAt <= HANDOFF_WAIT_MS

    // A failure the browser reported is only this window's if it carried this attempt's nonce.
    if (failedSignIn) {
      if (!valid) return

      clearHandoffState()
      setHandoff(false)
      setError("That sign-in did not finish. Try again.")

      return
    }

    // `valid` holds only with a ticket: a failure without one returned above.
    if (!valid || !ticket) {
      setFinishing(false)
      setError("That sign-in was not started here. Try again.")

      return
    }

    const to = RedirectPath.parse(sessionStorage.getItem(HANDOFF_REDIRECT_KEY) ?? redirectTo)

    void (async () => {
      const done = await collectHandoff(ticket, verifier).catch(() => null)

      if (!done) {
        setFinishing(false)
        setError("That sign-in expired. Try again.")

        return
      }

      clearHandoffState()
      // A whole path with its query and hash, so a chat comes back on its thread and turn.
      await navigate({ href: to })
    })()
  })

  const cancelSignIn = () => {
    handoffGeneration.current++
    clearHandoffState()
    setHandoff(false)
  }

  const startSignIn = async () => {
    // In a browser the Worker's own sign-in is the whole flow, so nothing is handed off.
    if (!desktopBridge()) {
      window.location.assign(browserSignInUrl(redirectTo))

      return
    }

    // Guard before the first await so a second click cannot start a second flow and overwrite
    // this one's nonce and verifier. Cancel and timeout release it through `handoff`.
    setError(null)
    setHandoff(true)
    const generation = ++handoffGeneration.current

    const verifier = newHandoffNonce()
    const challenge = await handoffChallenge(verifier).catch(() => null)

    if (generation !== handoffGeneration.current) return

    if (!challenge) {
      setHandoff(false)
      setError("Sign-in is unavailable. Try again.")

      return
    }

    const nonce = newHandoffNonce()

    sessionStorage.setItem(HANDOFF_KEY, nonce)
    sessionStorage.setItem(HANDOFF_TIME_KEY, String(Date.now()))
    sessionStorage.setItem(HANDOFF_VERIFIER_KEY, verifier)
    sessionStorage.setItem(HANDOFF_REDIRECT_KEY, RedirectPath.parse(redirectTo))

    const opened = await openSignIn(nonce, challenge)

    if (generation !== handoffGeneration.current) return

    // No browser opened, so waiting would be a ten minute dead end. Retire the attempt and say so.
    if (!opened) {
      cancelSignIn()
      setError("Vex could not open your browser. Open it, then try again.")
    }
  }

  const inApp = desktopBridge() !== null

  return (
    <AuthLayout
      title="Sign in to Vex"
      description={
        inApp
          ? "Your browser opens to sign in, then brings you back here."
          : "Vex's sign-in page opens here, then brings you back."
      }
      footer={
        inApp ? (
          "New to Vex? Sign up in the browser, by invite."
        ) : (
          <a className={QUIET_LINK} href="/welcome">
            Already paid? Get access
          </a>
        )
      }
    >
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void startSignIn()
        }}
      >
        <Button ref={primary} size="xl" type="submit" disabled={finishing || handoff}>
          {finishing ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" /> Signing in…
            </>
          ) : inApp ? (
            "Sign in with browser"
          ) : (
            "Continue to sign in"
          )}
        </Button>
        <div className="grid min-h-5 content-start justify-items-center">
          {handoff ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <output>Waiting for your browser…</output>
              <Button
                type="button"
                variant="link"
                size="chip"
                className="text-sm text-foreground"
                onClick={cancelSignIn}
              >
                Cancel sign-in
              </Button>
            </p>
          ) : null}
          <p role="alert" className="pb-3 text-xs text-destructive">
            {error}
          </p>
        </div>
      </form>
    </AuthLayout>
  )
}
