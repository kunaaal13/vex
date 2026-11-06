import { useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"

import { authClient } from "@/shared/auth/auth-client"
import { formText } from "@/shared/lib/form-data"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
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

    await navigate({ to: redirectTo ?? "/" })
  }

  return (
    <main className="grid min-h-svh place-items-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in to Kriyabot</CardTitle>
          <CardDescription>Your bots are waiting.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" name="email" type="email" autoComplete="email" required />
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
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" disabled={pending}>
              {pending ? "Signing in…" : "Sign in"}
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              Have an invite?{" "}
              <a className="underline underline-offset-4" href="/sign-up">
                Create an account
              </a>
            </p>
          </form>
        </CardContent>
      </Card>
    </main>
  )
}
