import { errorMessage } from "@kriyabot/shared/errors"
import { useSelector } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { useState } from "react"
import { z } from "zod"

import { authClient } from "@/shared/auth/auth-client"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { Button } from "@/shared/ui/button"

export function SignInPage({ redirectTo }: { redirectTo: string | undefined }) {
  const navigate = useNavigate()

  const [error, setError] = useState<string | null>(null)

  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    onSubmit: async ({ value, formApi }) => {
      setError(null)
      const { error: failure } = await authClient.signIn.email(value)

      if (failure) throw new Error(failure.message ?? "Could not sign in")

      formApi.reset()

      // MCP authorization continues outside the app's routes.
      if (redirectTo?.startsWith("/oauth/")) {
        window.location.assign(redirectTo)

        return
      }

      await navigate({ to: redirectTo ?? "/" })
    },
  })

  const pending = useSelector(form.store, (state) => state.isSubmitting)

  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to your bots."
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
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" /> Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </Button>
      </form>
    </AuthLayout>
  )
}
