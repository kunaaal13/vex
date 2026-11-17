import { useSelector } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { errorMessage } from "@vex/core/shared/errors"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"

import {
  collectHandoff,
  finishGoogleSignIn,
  handoffChallenge,
  newHandoffNonce,
  signIn,
} from "@/shared/auth/auth-client"
import { devSignIn, isDevBuild } from "@/shared/auth/dev-sign-in"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useRunOnce } from "@/shared/hooks/use-run-once"
import { desktopBridge } from "@/shared/lib/desktop"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { GoogleMark } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"

/** Why a Google sign-in in the browser came back without a session. */
type GoogleError = "no-account" | "failed" | "unavailable"

/** What to tell the user for each way a Google sign-in fails. */
const GOOGLE_ERROR_TEXT = {
  "no-account": "There's no Vex account for that Google address yet. Ask for an invite.",
  failed: "Google sign-in didn't finish. Try again.",
  unavailable: "Google sign-in isn't set up on this Vex. Sign in with your email.",
} satisfies Record<GoogleError, string>

const HANDOFF_WAIT_MS = 10 * 60_000
const HANDOFF_KEY = "vex-google-handoff"
const HANDOFF_TIME_KEY = "vex-google-handoff-time"
const HANDOFF_VERIFIER_KEY = "vex-google-handoff-verifier"

/** Forgets the handoff kept across the browser round-trip. */
function clearHandoffState(): void {
  sessionStorage.removeItem(HANDOFF_KEY)
  sessionStorage.removeItem(HANDOFF_TIME_KEY)
  sessionStorage.removeItem(HANDOFF_VERIFIER_KEY)
}

/**
 * Opens Google sign-in in the system browser. The return link must carry the app's nonce.
 */
function openGoogleSignIn(nonce: string, challenge: string): void {
  const origin = desktopBridge()?.apiOrigin

  if (origin) {
    window.open(
      `${origin}/desktop/google?handoff=${encodeURIComponent(nonce)}&challenge=${encodeURIComponent(challenge)}`,
      "_blank",
    )
  }
}

export function SignInPage({
  redirectTo,
  ticket,
  handoffNonce,
  googleError,
}: {
  redirectTo: string | undefined
  /** A Google sign-in's verifier-bound ticket. */
  ticket?: string | undefined
  handoffNonce?: string | undefined
  googleError?: GoogleError | undefined
}) {
  const navigate = useNavigate()

  const [error, setError] = useState<string | null>(
    googleError ? GOOGLE_ERROR_TEXT[googleError] : null,
  )
  const [finishing, setFinishing] = useState(Boolean(ticket))
  const [handoff, setHandoff] = useState(false)
  // Retires an in-flight challenge on cancel or timeout so the old one cannot write state.
  const handoffGeneration = useRef(0)

  useEffect(() => {
    if (!handoff) return

    const timer = setTimeout(() => {
      handoffGeneration.current++
      clearHandoffState()
      setHandoff(false)
    }, HANDOFF_WAIT_MS)

    return () => clearTimeout(timer)
  }, [handoff])

  /** Trades a one-time token for the session, then opens the app. */
  const finish = async (token: string) => {
    setFinishing(true)

    const result = await finishGoogleSignIn(token).catch(() => null)

    if (!result) {
      setFinishing(false)
      setError("Could not finish Google sign-in. Try again.")

      return
    }

    if (!result.error) {
      await navigate({ to: redirectTo ?? "/", search: {} })

      return
    }

    setFinishing(false)
    setError("That Google sign-in expired. Try again.")
  }

  useRunOnce(() => {
    if (!ticket) return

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

    if (!valid) {
      setFinishing(false)
      setError("That Google sign-in was not started here. Try again.")

      return
    }

    void (async () => {
      // KV can take a moment to deliver the ticket to the app's edge.
      for (let attempt = 0; attempt < 75; attempt++) {
        const token = await collectHandoff(ticket, verifier).catch(() => null)

        if (token) {
          clearHandoffState()
          await finish(token)

          return
        }

        await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      setFinishing(false)
      setError("That Google sign-in could not finish. Try again.")
    })()
  })

  const cancelGoogle = () => {
    handoffGeneration.current++
    clearHandoffState()
    setHandoff(false)
  }

  const startGoogle = async () => {
    // Guard before the first await so a second click cannot start a second flow and overwrite
    // this one's nonce and verifier. Cancel and timeout release it through `handoff`.
    setHandoff(true)
    const generation = ++handoffGeneration.current

    const verifier = newHandoffNonce()
    const challenge = await handoffChallenge(verifier).catch(() => null)

    if (generation !== handoffGeneration.current) return

    if (!challenge) {
      setHandoff(false)
      setError("Google sign-in is unavailable. Try again.")

      return
    }

    const nonce = newHandoffNonce()

    sessionStorage.setItem(HANDOFF_KEY, nonce)
    sessionStorage.setItem(HANDOFF_TIME_KEY, String(Date.now()))
    sessionStorage.setItem(HANDOFF_VERIFIER_KEY, verifier)
    setError(null)
    openGoogleSignIn(nonce, challenge)
  }

  /** A development build's way in: creates and signs in the local owner account. */
  const startDevSignIn = async () => {
    setError(null)
    setFinishing(true)

    const result = await devSignIn()

    if (result.ok) {
      await navigate({ to: redirectTo ?? "/" })

      return
    }

    setFinishing(false)
    setError(result.message ?? "Local sign-in failed.")
  }

  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    onSubmit: async ({ value, formApi }) => {
      setError(null)
      const { error: failure } = await signIn(value)

      if (failure) throw new Error(failure.message)

      formApi.reset()

      await navigate({ to: redirectTo ?? "/" })
    },
  })

  const pending = useSelector(form.store, (state) => state.isSubmitting)

  return (
    <AuthLayout
      title="Welcome back"
      footer={
        <>
          Have an invite?{" "}
          <Link to="/sign-up" className="font-medium text-foreground underline underline-offset-4">
            Create an account
          </Link>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void form
            .handleSubmit()
            .catch((cause: unknown) =>
              setError(errorMessage(cause, "Could not sign in. Try again.")),
            )
        }}
      >
        <form.AppField name="email" validators={{ onBlur: z.email() }}>
          {(field) => (
            <field.TextField
              label="Email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              readOnly={pending}
            />
          )}
        </form.AppField>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              readOnly={pending}
            />
          )}
        </form.AppField>
        {error ? (
          <p
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        <Button type="submit" size="xl" className="mt-1" disabled={pending || finishing}>
          {pending || finishing ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" /> Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </Button>
        <Button
          variant="outline"
          size="xl"
          disabled={pending || finishing || handoff}
          onClick={() => void startGoogle()}
        >
          <GoogleMark aria-hidden="true" />
          Continue with Google
        </Button>
        {handoff ? (
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <output>Waiting for Google…</output>
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-4"
              onClick={cancelGoogle}
            >
              Cancel
            </button>
          </div>
        ) : null}
        <p className="text-center text-xs text-muted-foreground">
          <a
            href="https://tryvex.cc"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            tryvex.cc
          </a>
          {" · "}
          <a href="mailto:hello@tryvex.cc" className="underline underline-offset-4">
            Contact
          </a>
        </p>
        {/* Development builds only: `isDevBuild()` is a compile-time false in a release, so this
            button and its handler are removed from the shipped bundle. */}
        {isDevBuild() ? (
          <Button
            variant="ghost"
            size="xl"
            disabled={pending || finishing}
            onClick={() => void startDevSignIn()}
          >
            Continue as local dev
          </Button>
        ) : null}
      </form>
    </AuthLayout>
  )
}
