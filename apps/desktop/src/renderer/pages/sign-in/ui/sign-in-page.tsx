import { useSelector } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { errorMessage } from "@vex/shared/errors"
import { useState } from "react"
import { z } from "zod"

import {
  collectHandoff,
  finishGoogleSignIn,
  newHandoffNonce,
  signIn,
} from "@/shared/auth/auth-client"
import { devSignIn, isDevBuild } from "@/shared/auth/dev-sign-in"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useInterval } from "@/shared/hooks/use-interval"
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

/** How often the page asks whether Google sign-in finished, and for how long. */
const HANDOFF_POLL_MS = 1500
const HANDOFF_WAIT_MS = 10 * 60_000

/**
 * Opens Google sign-in in the system browser with a fresh nonce, which the page then polls with.
 * The browser's `kriyabot://signed-in` link is the fallback when polling misses it.
 */
function openGoogleSignIn(nonce: string): void {
  const origin = desktopBridge()?.apiOrigin

  if (origin) {
    window.open(`${origin}/desktop/google?handoff=${encodeURIComponent(nonce)}`, "_blank")
  }
}

export function SignInPage({
  redirectTo,
  oneTimeToken,
  googleError,
}: {
  redirectTo: string | undefined
  /** A Google sign-in's one-time token, traded for a session on arrival. */
  oneTimeToken?: string | undefined
  googleError?: GoogleError | undefined
}) {
  const navigate = useNavigate()

  const [error, setError] = useState<string | null>(
    googleError ? GOOGLE_ERROR_TEXT[googleError] : null,
  )
  const [finishing, setFinishing] = useState(Boolean(oneTimeToken))
  const [handoff, setHandoff] = useState<{ nonce: string; startedAt: number } | null>(null)

  /** Trades a one-time token for the session, then opens the app. */
  const finish = async (token: string) => {
    setFinishing(true)

    const { error: failure } = await finishGoogleSignIn(token)

    if (!failure) {
      await navigate({ to: redirectTo ?? "/", search: {} })

      return
    }

    setFinishing(false)
    setError("That Google sign-in expired. Try again.")
  }

  useRunOnce(() => {
    if (oneTimeToken) void finish(oneTimeToken)
  })

  useInterval(
    () => {
      if (!handoff) return

      if (Date.now() - handoff.startedAt > HANDOFF_WAIT_MS) {
        setHandoff(null)

        return
      }

      void collectHandoff(handoff.nonce).then((token) => {
        if (!token) return

        setHandoff(null)
        void finish(token)
      })
    },
    handoff && !finishing ? HANDOFF_POLL_MS : null,
  )

  const startGoogle = () => {
    const nonce = newHandoffNonce()

    setError(null)
    setHandoff({ nonce, startedAt: Date.now() })
    openGoogleSignIn(nonce)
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
      description="Sign in to pick up where your bots left off."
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
        <Button variant="outline" size="xl" disabled={pending || finishing} onClick={startGoogle}>
          <GoogleMark aria-hidden="true" />
          {handoff ? "Waiting for Google…" : "Continue with Google"}
        </Button>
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
