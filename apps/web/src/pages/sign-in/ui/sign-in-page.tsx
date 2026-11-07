import { Link, useNavigate } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { type FormEvent, useState } from "react"

import { authClient } from "@/shared/auth/auth-client"
import { formText } from "@/shared/lib/form-data"
import { AuthLayout } from "@/shared/ui/auth-layout"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

export function SignInPage({ redirectTo }: { redirectTo: string | undefined }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setPending(true)
    setError(null)

    const { error: failure } = await authClient.signIn.email({
      email: formText(form, "email"),
      password: formText(form, "password"),
    })

    setPending(false)

    if (failure) {
      setError(failure.message ?? "Could not sign in")

      return
    }

    // An MCP app's sign-in continues on the Worker's /oauth page, outside the app's routes.
    if (redirectTo?.startsWith("/oauth/")) {
      window.location.assign(redirectTo)

      return
    }

    await navigate({ to: redirectTo ?? "/" })
  }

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
      <form className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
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
            autoComplete="current-password"
            required
          />
        </div>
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
