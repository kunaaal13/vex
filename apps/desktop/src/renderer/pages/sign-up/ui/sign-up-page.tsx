import { errorMessage } from "@kriyabot/shared/errors"
import { useSelector } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { z } from "zod"

import { signUpWithInvite } from "@/shared/auth/auth-client"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { Button } from "@/shared/ui/button"
import { Loader2 } from "@/shared/ui/icons"

export function SignUpPage({ invite }: { invite: string | undefined }) {
  const navigate = useNavigate()

  const [error, setError] = useState<string | null>(null)

  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "", inviteCode: invite ?? "" },
    onSubmit: async ({ value, formApi }) => {
      setError(null)

      const { error: failure } = await signUpWithInvite({
        ...value,
        inviteCode: invite ?? value.inviteCode,
      })

      if (failure) throw new Error(failure.message)

      formApi.reset()
      await navigate({ to: "/inbox" })
    },
  })

  const pending = useSelector(form.store, (state) => state.isSubmitting)

  return (
    <AuthLayout
      title="Join your team"
      description={
        invite
          ? "You’re invited to Kriya. Set up your account to meet your bots."
          : "Kriya is invite-only. Paste the code from your invite link."
      }
      footer={
        <>
          Already have an account?{" "}
          <Link to="/sign-in" className="font-medium text-foreground underline underline-offset-4">
            Sign in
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
              setError(errorMessage(cause, "Could not create the account. Try again.")),
            )
        }}
      >
        <form.AppField
          name="name"
          validators={{ onBlur: z.string().trim().min(1, "Enter your name.") }}
        >
          {(field) => (
            <field.TextField label="Name" autoComplete="name" required readOnly={pending} />
          )}
        </form.AppField>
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
        <form.AppField
          name="password"
          validators={{ onBlur: z.string().min(8, "Enter at least 8 characters.") }}
        >
          {(field) => (
            <field.TextField
              label="Password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              readOnly={pending}
            />
          )}
        </form.AppField>
        {invite ? null : (
          <div className="grid gap-2">
            <form.AppField name="inviteCode">
              {(field) => (
                <field.TextField label="Invite code" autoComplete="off" readOnly={pending} />
              )}
            </form.AppField>
            <p className="text-xs text-muted-foreground">
              Leave empty only if you are setting up Kriya as its owner.
            </p>
          </div>
        )}
        {error ? (
          <p
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        <Button type="submit" size="xl" className="mt-1" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" /> Creating account…
            </>
          ) : (
            "Create account"
          )}
        </Button>
      </form>
    </AuthLayout>
  )
}
