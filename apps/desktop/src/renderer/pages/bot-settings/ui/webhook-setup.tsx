import type { CreatedWebhook, Webhook, WebhookPreset } from "@vex/core/protocol/triggers"
import { WEBHOOK_PRESETS } from "@vex/core/triggers/webhook-presets"
import { useState } from "react"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { apiOrigin } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Check, Copy, Loader2 } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { IconTooltip } from "@/shared/ui/tooltip"

/** A webhook's full URL, from the path the bot returns once. */
const fullUrl = (path: string) => `${apiOrigin()}${path}`

/** A value to copy, with a copy button. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    await navigator.clipboard.writeText(value)
    setCopied(true)
  }

  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-md border bg-chat-code-surface px-3 py-2 text-xs break-all">
          {value}
        </code>
        <IconTooltip label={`Copy ${label.toLowerCase()}`}>
          <Button
            variant="outline"
            size="icon"
            aria-label={`Copy ${label.toLowerCase()}`}
            onClick={() => void onCopy()}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          </Button>
        </IconTooltip>
      </div>
    </div>
  )
}

/** A curl that sends a test delivery, signed with openssl over `timestamp.deliveryId.body`. */
function curlExample(url: string, signingSecret: string | null): string {
  const body = `'{"type": "hello", "from": "vex"}'`

  if (!signingSecret) {
    return `curl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -d ${body}`
  }

  return [
    `body=${body}; ts=$(date +%s); id=$(uuidgen)`,
    `sig=$(printf '%s.%s.%s' "$ts" "$id" "$body" | openssl dgst -sha256 -hmac '${signingSecret}' | sed 's/^.* //')`,
    `curl -X POST '${url}' \\`,
    "  -H 'Content-Type: application/json' \\",
    // Both header families, with the same values: a backend rolled back to the release before the
    // rename verifies the X-Kriya-* names, and one on the new release reads either.
    `  -H "X-Vex-Timestamp: $ts" -H "X-Kriya-Timestamp: $ts" -H "X-Delivery-Id: $id" \\`,
    `  -H "X-Vex-Signature: sha256=$sig" -H "X-Kriya-Signature: sha256=$sig" \\`,
    `  -d "$body"`,
  ].join("\n")
}

/** One numbered step of a sender's setup. */
function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[1.25rem_1fr] gap-2 text-sm">
      <span className="text-muted-foreground tabular-nums">{n}.</span>
      <div className="grid min-w-0 gap-2">{children}</div>
    </li>
  )
}

/** The events to tick in the sender, as a list. */
function EventList({ preset }: { preset: WebhookPreset }) {
  const { events } = WEBHOOK_PRESETS[preset]

  return (
    <ul className="flex flex-wrap gap-1">
      {events.map((event) => (
        <li key={event} className="rounded-md border px-1.5 py-0.5 text-xs">
          {event}
        </li>
      ))}
    </ul>
  )
}

/**
 * Pastes the signing secret a sender made (Linear, Stripe) into the webhook. The secret goes to
 * the bot once and is never shown again.
 */
export function PasteSecretForm({
  hook,
  onSave,
}: {
  hook: Webhook
  onSave: (secret: string) => Promise<void>
}) {
  const [secret, setSecret] = useState("")
  const save = useActionMutation({
    mutationFn: onSave,
    onSuccess: () => setSecret(""),
    successMessage: "Signing secret saved",
    errorMessage: "Could not save the signing secret",
  })
  const sender = WEBHOOK_PRESETS[hook.preset].label

  return (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()

        if (secret.trim()) save.mutate(secret.trim())
      }}
    >
      <Label htmlFor={`hook-secret-${hook.id}`}>{sender}'s signing secret</Label>
      <div className="flex gap-2">
        <Input
          id={`hook-secret-${hook.id}`}
          type="password"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          placeholder={hook.preset === "stripe" ? "whsec_…" : "lin_wh_…"}
          readOnly={save.isPending}
        />
        <Button type="submit" disabled={save.isPending || secret.trim().length < 8}>
          {save.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {hook.signed
          ? "A secret is saved. Paste a new one only when you change it in the sender."
          : `Deliveries are turned away until you paste it.`}
      </p>
    </form>
  )
}

/** GitHub: repository Settings → Webhooks, with the URL, content type, secret and events. */
function GithubSteps({ url, secret }: { url: string; secret: string | null }) {
  return (
    <ol className="grid gap-3">
      <Step n={1}>
        In the repository (or organisation) on GitHub, open Settings → Webhooks → Add webhook.
      </Step>
      <Step n={2}>
        <CopyField label="Payload URL" value={url} />
      </Step>
      <Step n={3}>
        <p>
          Content type: <code>application/json</code>
        </p>
      </Step>
      <Step n={4}>
        {secret ? (
          <CopyField label="Secret" value={secret} />
        ) : (
          <p className="text-muted-foreground">
            Secret: leave as it is (this is a new URL; the signing secret did not change).
          </p>
        )}
      </Step>
      <Step n={5}>
        <p>Choose "Let me select individual events" and tick:</p>
        <EventList preset="github" />
      </Step>
      <Step n={6}>
        <p className="text-muted-foreground">
          A chat that follows a pull request (its tag in the chat header, or found from a project
          chat's branch) wakes on a failed check, a review, or a comment from someone with write
          access. Other events run in this webhook's chat.
        </p>
      </Step>
    </ol>
  )
}

/** Linear: Settings → API → Webhooks, then its signing secret pasted back here. */
function LinearSteps({ url, hook, onSecret }: SenderStepsProps) {
  return (
    <ol className="grid gap-3">
      <Step n={1}>In Linear, open Settings → API → Webhooks → New webhook.</Step>
      <Step n={2}>
        <CopyField label="URL" value={url} />
      </Step>
      <Step n={3}>
        <p>Tick these data change events:</p>
        <EventList preset="linear" />
      </Step>
      <Step n={4}>
        <p>Save it, then copy the signing secret Linear shows and paste it here.</p>
        <PasteSecretForm hook={hook} onSave={onSecret} />
      </Step>
    </ol>
  )
}

/** Stripe: Developers → Webhooks → Add endpoint, then its signing secret pasted back here. */
function StripeSteps({ url, hook, onSecret }: SenderStepsProps) {
  return (
    <ol className="grid gap-3">
      <Step n={1}>In the Stripe Dashboard, open Developers → Webhooks → Add endpoint.</Step>
      <Step n={2}>
        <CopyField label="Endpoint URL" value={url} />
      </Step>
      <Step n={3}>
        <p>Select the events to send, for example:</p>
        <EventList preset="stripe" />
      </Step>
      <Step n={4}>
        <p>Add the endpoint, reveal its signing secret, and paste it here.</p>
        <PasteSecretForm hook={hook} onSave={onSecret} />
      </Step>
    </ol>
  )
}

interface SenderStepsProps {
  url: string
  hook: Webhook
  onSecret: (secret: string) => Promise<void>
}

/** Any sender: the URL, the signing secret and how to sign, and a curl to try it. */
function CustomSteps({ url, secret }: { url: string | null; secret: string | null }) {
  return (
    <div className="grid gap-3">
      {url ? <CopyField label="URL" value={url} /> : null}
      {secret ? (
        <>
          <CopyField label="Signing secret" value={secret} />
          <p className="text-xs text-muted-foreground">
            Send <code>X-Vex-Timestamp</code> (Unix seconds) and a delivery id (
            <code>X-Delivery-Id</code>), and sign <code>timestamp.id.body</code> with HMAC-SHA256 as{" "}
            <code>X-Vex-Signature: sha256=&lt;hex&gt;</code>. Deliveries more than 5 minutes old are
            turned away, and an id is run once in 7 days. Without a timestamp, sign the body alone
            (no replay window). The older <code>X-Kriya-*</code> names are still accepted, so a
            sender set up before the rename keeps working.
          </p>
        </>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Name the event in <code>X-Vex-Event</code> (or a <code>type</code> field) to filter by it.
        Try it:
      </p>
      <pre className="overflow-x-auto rounded-md bg-chat-code-surface p-3 text-xs">
        {curlExample(url ?? "<your webhook URL>", secret)}
      </pre>
    </div>
  )
}

/**
 * What to paste into the sender, shown when a webhook's URL or signing secret exists in the clear
 * (the one time each does): per preset, the URL, the content type, the secret and the events.
 */
export function WebhookSetupDialog({
  created,
  onClose,
  onSecret,
}: {
  created: CreatedWebhook | null
  onClose: () => void
  onSecret: (hook: Webhook, secret: string) => Promise<void>
}) {
  const url = created?.path ? fullUrl(created.path) : null
  const secret = created?.signingSecret ?? null
  const hook = created?.webhook ?? null
  const preset = hook?.preset ?? "custom"
  const sender = WEBHOOK_PRESETS[preset]

  return (
    <Dialog open={created !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{hook?.name}</DialogTitle>
          <DialogDescription>
            {preset === "custom"
              ? "Copy now: this is shown only once. Anyone with the URL can start the bot, so keep it secret."
              : `Set this up in ${sender.label}. Copy now: the URL${secret ? " and secret are" : " is"} shown only once.`}
          </DialogDescription>
        </DialogHeader>
        {hook && preset === "github" && url ? <GithubSteps url={url} secret={secret} /> : null}
        {hook && preset === "linear" && url ? (
          <LinearSteps url={url} hook={hook} onSecret={(value) => onSecret(hook, value)} />
        ) : null}
        {hook && preset === "stripe" && url ? (
          <StripeSteps url={url} hook={hook} onSecret={(value) => onSecret(hook, value)} />
        ) : null}
        {preset === "custom" ? <CustomSteps url={url} secret={secret} /> : null}
        {preset === "github" && !url && secret ? (
          <div className="grid gap-2">
            <CopyField label="Secret" value={secret} />
            <p className="text-xs text-muted-foreground">
              Paste it as the webhook's Secret in GitHub: Settings → Webhooks → Edit.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
