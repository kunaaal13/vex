import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"
import { z } from "zod"

import { Button } from "@/shared/ui/button"
import { UserPlus } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

const InviteResponse = z.object({ email: z.string() })

/** Asks Vex to email a WorkOS invitation; it answers 403 unless the user is an owner or admin. */
async function sendInvite(email: string): Promise<string> {
  const response = await fetch("/api/invites", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  })

  if (!response.ok) {
    throw new Error(
      response.status === 403
        ? "Only owners and admins can invite. Ask one of them to send it."
        : "Could not send the invite. Try again in a moment.",
    )
  }

  return InviteResponse.parse(await response.json()).email
}

/** Invite someone by email. Shown on the People page. */
export function InviteLink() {
  const [email, setEmail] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function send() {
    setBusy(true)
    setError(null)
    setSentTo(null)

    try {
      setSentTo(await sendInvite(email.trim()))
      setEmail("")
    } catch (cause) {
      setError(errorMessage(cause, "Could not send the invite. Try again in a moment."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-2 p-4">
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <Label htmlFor="invite-email">Email address</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="invite-email"
            className="min-w-0 flex-1 basis-48"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            readOnly={busy}
          />
          <Button type="submit" disabled={busy || email.trim() === ""}>
            <UserPlus aria-hidden="true" />
            Invite
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          They get an email, join by signing in with that address, and start with their own bots and
          model connections.
        </p>
      </form>
      {sentTo ? <output className="text-xs">Invitation emailed to {sentTo}.</output> : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
