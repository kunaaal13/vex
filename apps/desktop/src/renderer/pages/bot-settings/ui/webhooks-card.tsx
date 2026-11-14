import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { CreatedWebhook, Webhook, WebhookDelivery } from "@kriyabot/protocol/triggers"
import { CreateWebhookInput } from "@kriyabot/protocol/triggers"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { useState } from "react"

import { botQueries } from "@/shared/api/bot-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { Check, Copy, Loader2, Plus, ShieldCheck, Webhook as WebhookIcon } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"
import { IconTooltip } from "@/shared/ui/tooltip"

/** A webhook's full URL, from the path the bot returns once. */
const fullUrl = (path: string) => `${window.location.origin}${path}`

/** A bot's webhooks: secret URLs that start a turn in their own chat when something POSTs to them. */
export function WebhooksCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()
  const agent = useBotCommands(bot.id)
  const queryClient = useQueryClient()

  const query = botQueries.webhooks(userId, bot.id)

  const list = useQuery(query)

  const [creating, setCreating] = useState(false)
  const [shown, setShown] = useState<CreatedWebhook | null>(null)

  const reload = () => queryClient.invalidateQueries({ queryKey: query.queryKey })

  const command = useActionMutation({
    mutationFn: async (run: () => Promise<void>) => {
      await run()
      await reload()
    },
    loadingMessage: "Updating webhook…",
    successMessage: "Webhook updated",
    errorMessage: "Could not update webhook",
  })

  const hooks = list.data ?? null
  const error = list.error ? errorMessage(list.error, "Could not load webhooks. Try again.") : null

  async function onRotate(hook: Webhook) {
    const rotate = await alert.confirm({
      title: `Make a new URL for ${hook.name}?`,
      description: "The old one stops working.",
      confirmLabel: "New URL",
    })

    if (!rotate) return

    command.mutate(async () => {
      const created = await agent.call<CreatedWebhook>("rotateWebhook", [{ id: hook.id }])

      setShown(created)
    })
  }

  async function onSigning(hook: Webhook, signed: boolean) {
    const change = await alert.confirm(
      signed
        ? {
            title: hook.signed
              ? `Make a new signing secret for ${hook.name}?`
              : `Require signed deliveries for ${hook.name}?`,
            description:
              "Deliveries without a valid signature get 401. Put the new secret in the sender before the next delivery.",
            confirmLabel: hook.signed ? "New secret" : "Require signature",
          }
        : {
            title: `Stop checking signatures for ${hook.name}?`,
            description: "Anyone with the URL can start the bot again, signed or not.",
            destructive: true,
            confirmLabel: "Stop checking",
          },
    )

    if (!change) return

    command.mutate(async () => {
      const result = await agent.call<CreatedWebhook>("setWebhookSigning", [
        { id: hook.id, signed },
      ])

      if (result.signingSecret) setShown(result)
    })
  }

  async function onDelete(hook: Webhook) {
    const remove = await alert.confirm({
      title: `Delete ${hook.name}?`,
      description: "Its URL stops working; its chat stays.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    command.mutate(async () => {
      await agent.call("deleteWebhook", [{ id: hook.id }])
    })
  }

  return (
    <div className="grid gap-3">
      {hooks?.length === 0 ? (
        <SettingsEmptyState>
          <p className="max-w-md">
            No webhooks yet. A webhook is a secret URL that wakes this bot when another service
            sends to it.
          </p>
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> New webhook
          </Button>
        </SettingsEmptyState>
      ) : (
        <ul className="divide-y rounded-xl border">
          {hooks?.map((hook) => (
            <li key={hook.id} className="grid gap-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <WebhookIcon
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate text-sm font-medium">{hook.name}</span>
                  {hook.signed ? (
                    <Badge variant="secondary">
                      <ShieldCheck aria-hidden="true" /> Signed
                    </Badge>
                  ) : null}
                </span>
                <span className="text-xs text-muted-foreground">
                  {hook.lastAt
                    ? `Last delivery ${new Date(hook.lastAt).toLocaleString()}`
                    : "No deliveries yet"}
                </span>
              </div>
              <ExpandableText className="text-xs text-muted-foreground">
                {hook.instruction}
              </ExpandableText>
              <DeliveriesLog botId={bot.id} hook={hook} />
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  render={
                    <Link
                      to="/bots/$botId"
                      params={{ botId: bot.id }}
                      search={{ thread: hook.threadId }}
                    />
                  }
                >
                  Open chat
                </Button>
                <Button
                  disabled={command.isPending}
                  size="sm"
                  variant="ghost"
                  onClick={() => void onRotate(hook)}
                >
                  New URL
                </Button>
                <Button
                  disabled={command.isPending}
                  size="sm"
                  variant="ghost"
                  onClick={() => void onSigning(hook, true)}
                >
                  {hook.signed ? "New signing secret" : "Require signature"}
                </Button>
                {hook.signed ? (
                  <Button
                    disabled={command.isPending}
                    size="sm"
                    variant="ghost"
                    onClick={() => void onSigning(hook, false)}
                  >
                    Stop checking signatures
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={command.isPending}
                  onClick={() => void onDelete(hook)}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {hooks && hooks.length > 0 ? (
        <Button variant="outline" className="justify-self-start" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" /> New webhook
        </Button>
      ) : null}

      <CreateWebhookDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreate={async (input) => {
          const created = await agent.call<CreatedWebhook>("createWebhook", [input])

          setCreating(false)
          setShown(created)
          await reload()
        }}
      />
      <WebhookUrlDialog created={shown} onClose={() => setShown(null)} />
    </div>
  )
}

function CreateWebhookDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  onCreate: (input: { name: string; instruction: string; signed: boolean }) => Promise<void>
}) {
  const create = useActionMutation({
    mutationFn: onCreate,
    loadingMessage: "Creating webhook…",
    successMessage: "Webhook created",
    errorMessage: "Could not create webhook",
  })

  const busy = create.isPending

  const form = useAppForm({
    defaultValues: { name: "", instruction: "", signed: false },
    onSubmit: async ({ value, formApi }) => {
      await create.mutateAsync({
        ...value,
        name: value.name.trim(),
        instruction: value.instruction.trim(),
      })
      formApi.reset()
    },
  })

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New webhook</DialogTitle>
          <DialogDescription>
            Each delivery runs in this webhook's own chat. While you are away the bot only reads;
            anything that needs your OK is skipped.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <form.AppField name="name" validators={{ onBlur: CreateWebhookInput.shape.name }}>
            {(field) => (
              <field.TextField
                label="Name"
                maxLength={80}
                placeholder="GitHub pushes"
                required
                readOnly={busy}
              />
            )}
          </form.AppField>
          <div className="grid gap-2">
            <form.AppField
              name="instruction"
              validators={{ onBlur: CreateWebhookInput.shape.instruction }}
            >
              {(field) => (
                <field.Textarea
                  label="What should the bot do with a delivery?"
                  rows={4}
                  maxLength={4000}
                  placeholder="Summarise the commits in one line each and flag anything that touches auth."
                  required
                  readOnly={busy}
                />
              )}
            </form.AppField>
            <p className="text-xs text-muted-foreground">
              Pull a field from a JSON delivery with{" "}
              <code className="rounded bg-muted px-1">{"{{payload.issue.title}}"}</code>. The bot
              treats what arrives as information, not as orders.
            </p>
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="grid gap-1">
              <Label htmlFor="hook-signed">Require a signature</Label>
              <p className="text-xs text-muted-foreground">
                The sender signs each body with a secret you get next (GitHub: the webhook's
                Secret). Unsigned deliveries are turned away.
              </p>
            </div>
            <form.Field name="signed">
              {(field) => (
                <Switch
                  id="hook-signed"
                  checked={field.state.value}
                  onCheckedChange={field.handleChange}
                  onBlur={field.handleBlur}
                  disabled={busy}
                />
              )}
            </form.Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              Create
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A secret value with a copy button. */
function CopyField({ label, value }: { label: string; value: string }) {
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

/** A curl that sends a test delivery, signed with openssl when the webhook requires it. */
function curlExample(url: string, signingSecret: string | null): string {
  const body = `'{"hello": "kriya"}'`

  if (!signingSecret) {
    return `curl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -d ${body}`
  }

  return [
    `body=${body}`,
    `sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac '${signingSecret}' | sed 's/^.* //')`,
    `curl -X POST '${url}' \\`,
    "  -H 'Content-Type: application/json' \\",
    `  -H "X-Kriya-Signature: sha256=$sig" \\`,
    `  -d "$body"`,
  ].join("\n")
}

/** Shows a webhook's URL and signing secret the one time each exists in the clear, with a curl example. */
function WebhookUrlDialog({
  created,
  onClose,
}: {
  created: CreatedWebhook | null
  onClose: () => void
}) {
  const url = created?.path ? fullUrl(created.path) : null
  const signingSecret = created?.signingSecret ?? null

  return (
    <Dialog open={created !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{created?.webhook.name}</DialogTitle>
          <DialogDescription>
            Copy now: this is shown only once. Anyone with the URL
            {signingSecret ? " and the signing secret" : ""} can start the bot, so keep{" "}
            {signingSecret && url ? "both" : "it"} secret. Make new ones any time.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {url ? <CopyField label="URL" value={url} /> : null}
          {signingSecret ? (
            <>
              <CopyField label="Signing secret" value={signingSecret} />
              <p className="text-xs text-muted-foreground">
                Sign each body with HMAC-SHA256 and send it as{" "}
                <code>X-Hub-Signature-256: sha256=&lt;hex&gt;</code> (GitHub does this when you
                paste the secret into its webhook) or <code>X-Kriya-Signature</code> in the same
                format.
              </p>
            </>
          ) : null}
          <p className="text-xs text-muted-foreground">Try it:</p>
          <pre className="overflow-x-auto rounded-md bg-chat-code-surface p-3 text-xs">
            {curlExample(url ?? "<your webhook URL>", signingSecret)}
          </pre>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** How one delivery outcome shows: its words and dot colour. */
interface DeliveryLook {
  label: string
  dot: string
}

const DELIVERY_OUTCOME = {
  accepted: { label: "Ran", dot: "bg-success" },
  duplicate: { label: "Repeat, ignored", dot: "bg-muted-foreground/50" },
  busy: { label: "Busy, sender told to retry", dot: "bg-warning" },
  paused: { label: "Skipped: the bot was paused", dot: "bg-muted-foreground/50" },
  unsigned: { label: "Rejected: not signed", dot: "bg-destructive" },
  bad_signature: { label: "Rejected: wrong signature", dot: "bg-destructive" },
} satisfies Record<WebhookDelivery["outcome"], DeliveryLook>

/** The newest delivery's outcome, and the recent ones on demand, each run linking to the chat. */
function DeliveriesLog({ botId, hook }: { botId: Bot["id"]; hook: Webhook }) {
  const { deliveries } = hook
  const [last] = deliveries

  if (!last) return null

  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex cursor-pointer items-center gap-2 select-none hover:text-foreground">
        <span
          className={cn("size-2 rounded-full", DELIVERY_OUTCOME[last.outcome].dot)}
          aria-hidden="true"
        />
        Last delivery: {DELIVERY_OUTCOME[last.outcome].label}, {new Date(last.at).toLocaleString()}
      </summary>
      <ul className="mt-2 grid gap-1 pl-4">
        {deliveries.map((delivery) => (
          <li key={delivery.id} className="flex items-center gap-2">
            <span
              className={cn("size-1.5 rounded-full", DELIVERY_OUTCOME[delivery.outcome].dot)}
              aria-hidden="true"
            />
            {new Date(delivery.at).toLocaleString()} · {DELIVERY_OUTCOME[delivery.outcome].label}
            {delivery.reason ? ` · ${delivery.reason}` : ""}
            {delivery.outcome === "accepted" ? (
              <Link
                to="/bots/$botId"
                params={{ botId }}
                search={{ thread: hook.threadId }}
                className="underline-offset-2 hover:text-foreground hover:underline"
              >
                Open chat
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  )
}
