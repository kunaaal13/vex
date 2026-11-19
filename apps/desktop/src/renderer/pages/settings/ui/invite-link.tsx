import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"
import { z } from "zod"

import { Button } from "@/shared/ui/button"
import { UserPlus } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"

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
    <div className="grid gap-2">
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <div className="flex gap-2">
          <Input
            aria-label="Email address"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            readOnly={busy}
          />
          <Button type="submit" variant="outline" disabled={busy || email.trim() === ""}>
            <UserPlus aria-hidden="true" />
            Invite
          </Button>
        </div>
        <p className="px-1 text-xs text-muted-foreground">
          WorkOS emails them the invitation. They join by signing in with that address, and get
          their own bots and engine logins.
        </p>
      </form>
      {sentTo ? <output className="px-1 text-xs">Invitation emailed to {sentTo}.</output> : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
