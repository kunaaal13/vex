import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { CreatedWebhook, Webhook } from "@kriyabot/protocol/triggers"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { Check, Copy, Loader2, Plus, Webhook as WebhookIcon } from "lucide-react"
import { type FormEvent, useCallback, useEffect, useState } from "react"

import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Empty, EmptyDescription } from "@/shared/ui/empty"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

/** A webhook's full URL, from the path the bot returns once. */
const fullUrl = (path: string) => `${window.location.origin}${path}`

/** A bot's webhooks: secret URLs that start a turn in their own chat when something POSTs to them. */
export function WebhooksCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()
  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })
  const [hooks, setHooks] = useState<Webhook[] | null>(null)
  const [creating, setCreating] = useState(false)
  const [shown, setShown] = useState<CreatedWebhook | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setHooks(await agent.call<Webhook[]>("listWebhooks"))
  }, [agent])

  useEffect(() => {
    void agent.ready.then(() => agent.call<Webhook[]>("listWebhooks")).then(setHooks)
  }, [agent])

  async function onRotate(hook: Webhook) {
    const rotate = await alert.confirm({
      title: `Make a new URL for ${hook.name}?`,
      description: "The old one stops working.",
      confirmLabel: "New URL",
    })

    if (!rotate) return

    try {
      setShown(await agent.call<CreatedWebhook>("rotateWebhook", [{ id: hook.id }]))
    } catch (cause) {
      setError(errorMessage(cause, "Could not rotate"))
    }
  }

  async function onDelete(hook: Webhook) {
    const remove = await alert.confirm({
      title: `Delete ${hook.name}?`,
      description: "Its URL stops working; its chat stays.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    await agent.call("deleteWebhook", [{ id: hook.id }])
    await reload()
  }

  return (
    <div className="grid gap-3">
      {hooks?.length === 0 ? (
        <Empty>
          <EmptyDescription>
            No webhooks yet. A webhook gives this bot a secret URL: when GitHub, Stripe, a cron job
            or a script POSTs to it, the bot reads what arrived and acts on your instruction.
          </EmptyDescription>
        </Empty>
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
                <Button size="sm" variant="ghost" onClick={() => void onRotate(hook)}>
                  New URL
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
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
      <Button variant="outline" className="justify-self-start" onClick={() => setCreating(true)}>
        <Plus aria-hidden="true" /> New webhook
      </Button>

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
  onCreate: (input: { name: string; instruction: string }) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setBusy(true)
    setError(null)

    try {
      await onCreate({ name: formText(form, "name"), instruction: formText(form, "instruction") })
    } catch (cause) {
      setError(errorMessage(cause, "Could not create the webhook"))
    } finally {
      setBusy(false)
    }
  }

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
        <form className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
          <div className="grid gap-2">
            <Label htmlFor="hook-name">Name</Label>
            <Input id="hook-name" name="name" maxLength={80} placeholder="GitHub pushes" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="hook-instruction">What should the bot do with a delivery?</Label>
            <Textarea
              id="hook-instruction"
              name="instruction"
              rows={4}
              placeholder="Summarise the commits in one line each and flag anything that touches auth."
              required
            />
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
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

/** Shows a webhook's URL the one time it exists in the clear, with a curl example. */
function WebhookUrlDialog({
  created,
  onClose,
}: {
  created: CreatedWebhook | null
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const url = created ? fullUrl(created.path) : ""

  async function onCopy() {
    await navigator.clipboard.writeText(url)
    setCopied(true)
  }

  return (
    <Dialog
      open={created !== null}
      onOpenChange={(next) => {
        if (!next) {
          setCopied(false)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{created?.webhook.name} URL</DialogTitle>
          <DialogDescription>
            Copy it now: it is shown only once. Anyone with this URL can start the bot, so keep it
            secret. Make a new one any time.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded-md border bg-chat-code-surface px-3 py-2 text-xs break-all">
              {url}
            </code>
            <Button
              variant="outline"
              size="icon"
              aria-label="Copy URL"
              onClick={() => void onCopy()}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Try it:</p>
          <pre className="overflow-x-auto rounded-md bg-chat-code-surface p-3 text-xs">
            {`curl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"hello": "kriyabot"}'`}
          </pre>
        </div>
      </DialogContent>
    </Dialog>
  )
}
