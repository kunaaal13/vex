import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"

import { collectHandoff, handoffChallenge, newHandoffNonce } from "@/shared/auth/auth-client"
import { useRunOnce } from "@/shared/hooks/use-run-once"
import { desktopBridge } from "@/shared/lib/desktop"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"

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

/** Opens WorkOS sign-in in the system browser. The return link must carry the app's nonce. */
function openSignIn(nonce: string, challenge: string): void {
  const origin = desktopBridge()?.apiOrigin

  if (origin) {
    window.open(
      `${origin}/desktop/workos?handoff=${encodeURIComponent(nonce)}&challenge=${encodeURIComponent(challenge)}`,
      "_blank",
    )
  }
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

  const [error, setError] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(Boolean(ticket))
  const [handoff, setHandoff] = useState(false)
  // Retires an in-flight attempt on cancel or timeout so the old one cannot write state.
  const handoffGeneration = useRef(0)

  useEffect(() => {
    if (!handoff) return undefined

    const timer = setTimeout(() => {
      handoffGeneration.current++
      clearHandoffState()
      setHandoff(false)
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

    if (!valid) {
      setFinishing(false)
      setError("That sign-in was not started here. Try again.")

      return
    }

    const to = RedirectPath.parse(sessionStorage.getItem(HANDOFF_REDIRECT_KEY) ?? redirectTo)

    void (async () => {
      const done = await collectHandoff(ticket as string, verifier).catch(() => null)

      if (!done) {
        setFinishing(false)
        setError("That sign-in expired. Try again.")

        return
      }

      clearHandoffState()
      await navigate({ to, search: {} })
    })()
  })

  const cancelSignIn = () => {
    handoffGeneration.current++
    clearHandoffState()
    setHandoff(false)
  }

  const startSignIn = async () => {
    // Guard before the first await so a second click cannot start a second flow and overwrite
    // this one's nonce and verifier. Cancel and timeout release it through `handoff`.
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
    setError(null)
    openSignIn(nonce, challenge)
  }

  return (
    <AuthLayout
      title="Sign in to Vex"
      description="Your browser opens to sign in, then brings you back here."
      footer="New to Vex? Signing up happens in your browser. An invite email gets you in."
    >
      <div className="grid gap-2">
        <Button size="xl" disabled={finishing || handoff} onClick={() => void startSignIn()}>
          {finishing ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" /> Signing in…
            </>
          ) : (
            "Sign in with browser"
          )}
        </Button>
        <div className="grid min-h-5 content-start justify-items-center">
          {handoff ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <output>Waiting for your browser…</output>
              <button
                type="button"
                className="font-medium text-foreground underline underline-offset-4"
                onClick={cancelSignIn}
              >
                Cancel
              </button>
            </p>
          ) : null}
          <p role="alert" aria-live="polite" className="text-sm text-destructive">
            {error}
          </p>
        </div>
      </div>
    </AuthLayout>
  )
}
