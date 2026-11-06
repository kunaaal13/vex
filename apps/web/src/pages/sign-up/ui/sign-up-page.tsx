import { useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"

import { signUpWithInvite } from "@/shared/auth/auth-client"
import { formText } from "@/shared/lib/form-data"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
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
      inviteCode: formText(form, "inviteCode"),
    })

    setPending(false)

    if (failure) {
      setError(failure.message ?? "Could not create the account")

      return
    }

    await navigate({ to: "/" })
  }

  return (
    <main className="grid min-h-svh place-items-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Create your account</CardTitle>
          <CardDescription>Kriyabot is invite-only. Paste the code you were sent.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
            <div className="grid gap-2">
              <Label htmlFor="name">Name</Label>
              <Input id="name" name="name" autoComplete="name" required />
            </div>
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
                autoComplete="new-password"
                minLength={8}
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inviteCode">Invite code</Label>
              <Input id="inviteCode" name="inviteCode" defaultValue={invite ?? ""} />
              <p className="text-xs text-muted-foreground">The owner's first sign-up needs none.</p>
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create account"}
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              Already have one?{" "}
              <a className="underline underline-offset-4" href="/sign-in">
                Sign in
              </a>
            </p>
          </form>
        </CardContent>
      </Card>
    </main>
  )
}
