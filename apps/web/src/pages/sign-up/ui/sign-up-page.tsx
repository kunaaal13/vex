import { Link, useNavigate } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { type FormEvent, useState } from "react"

import { signUpWithInvite } from "@/shared/auth/auth-client"
import { formText } from "@/shared/lib/form-data"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

export function SignUpPage({ invite }: { invite: string | undefined }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setPending(true)
    setError(null)

    const { error: failure } = await signUpWithInvite({
      name: formText(form, "name"),
      email: formText(form, "email"),
      password: formText(form, "password"),
      inviteCode: invite ?? formText(form, "inviteCode"),
    })

    setPending(false)

    if (failure) {
      setError(failure.message ?? "Could not create the account")

      return
    }

    await navigate({ to: "/" })
  }

  return (
    <AuthLayout
      title="Create your account"
      description={
        invite
          ? "You've been invited to Kriyabot. Pick a password to join."
          : "Kriyabot is invite-only. Paste the code from your invite link."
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
      <form className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
        <div className="grid gap-2">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" autoComplete="name" required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
          />
          <p className="text-xs text-muted-foreground">At least 8 characters.</p>
        </div>
        {invite ? null : (
          <div className="grid gap-2">
            <Label htmlFor="inviteCode">Invite code</Label>
            <Input id="inviteCode" name="inviteCode" autoComplete="off" />
            <p className="text-xs text-muted-foreground">
              Leave empty only if you are setting up Kriyabot as its owner.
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
        <Button type="submit" size="lg" disabled={pending}>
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
