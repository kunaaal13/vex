import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"
import { z } from "zod"

import { Button } from "@/shared/ui/button"
import { Check, Copy, UserPlus } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"

const InviteResponse = z.object({ code: z.string() })

/** Mints an invite link; the server answers 403 unless the user is an owner or admin. */
async function mintInviteLink(): Promise<string> {
  const response = await fetch("/api/invites", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })

  if (!response.ok) {
    throw new Error(
      response.status === 403
        ? "Only owners and admins can invite. Ask one of them for a link."
        : "Could not create an invite. Try again in a moment.",
    )
  }

  const { code } = InviteResponse.parse(await response.json())

  return `${window.location.origin}/sign-up?invite=${code}`
}

/** Invite someone: mint a one-time sign-up link and copy it. Shown on the People page. */
export function InviteLink() {
  const [link, setLink] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  async function create() {
    setBusy(true)
    setError(null)
    setCopied(false)

    try {
      const minted = await mintInviteLink()

      setLink(minted)
      await copy(minted)
    } catch (cause) {
      setError(errorMessage(cause, "Could not create an invite. Try again in a moment."))
    } finally {
      setBusy(false)
    }
  }

  async function copy(value: string) {
    const done = await navigator.clipboard.writeText(value).then(
      () => true,
      () => false,
    )

    setCopied(done)
  }

  return (
    <div className="grid gap-2">
      <div className="grid justify-items-start gap-1.5">
        <Button variant="outline" onClick={() => void create()} disabled={busy}>
          <UserPlus aria-hidden="true" />
          {link ? "Create another link" : "Create invite link"}
        </Button>
        <p className="px-1 text-xs text-muted-foreground">
          Each link works once; they get their own bots and engine logins.
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-md text-destructive">
          {error}
        </p>
      ) : null}
      {link ? (
        <div className="flex gap-2">
          <Input
            aria-label="Invite link (works once)"
            readOnly
            value={link}
            onFocus={(event) => event.target.select()}
          />
          <Button variant="outline" size="sm" onClick={() => void copy(link)}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
