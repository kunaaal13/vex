import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type {
  CreatedWebhook,
  Webhook,
  WebhookDelivery,
  WebhookFilters,
  WebhookPreset,
} from "@vex/core/triggers/schema"
import { CreateWebhookInput, WebhookPreset as WebhookPresets } from "@vex/core/triggers/schema"
import { WEBHOOK_PRESETS } from "@vex/core/triggers/webhook-presets"
import { errorMessage } from "@vex/core/utils/errors"
import { cn } from "cn"
import { type ReactNode, useState } from "react"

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
import { Loader2, Plus, ShieldCheck, Webhook as WebhookIcon } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SettingsList, SettingsRow } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { StatusDot, type StatusTone } from "@/shared/ui/status-chip"
import { Switch } from "@/shared/ui/switch"

import { fullTime, timeAgo } from "../model/moments"
import { WebhookFiltersDialog } from "./webhook-filters-dialog"
import { PasteSecretForm, WebhookSetupDialog } from "./webhook-setup"

/** How many filters a webhook has, for its badge. */
function filterCount(filters: WebhookFilters): number {
  return filters.events.length + filters.match.length
}

/** A bot's webhooks: secret URLs that start a turn in their own chat when something POSTs to them. */
export function WebhooksCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()
  const agent = useBotCommands(bot.id)
  const queryClient = useQueryClient()

  const query = botQueries.webhooks(userId, bot.id)

  const list = useQuery(query)

  const [creating, setCreating] = useState(false)
  const [shown, setShown] = useState<CreatedWebhook | null>(null)
  const [filtering, setFiltering] = useState<Webhook | null>(null)
  const [pasting, setPasting] = useState<Webhook | null>(null)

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

  async function saveSenderSecret(hook: Webhook, secret: string) {
    await agent.call<CreatedWebhook>("setWebhookSigning", [{ id: hook.id, signed: true, secret }])
    await reload()
  }

  async function saveFilters(hook: Webhook, filters: WebhookFilters) {
    await agent.call<Webhook>("updateWebhook", [{ id: hook.id, filters }])
    await reload()
  }

  async function onRotate(hook: Webhook) {
    const rotate = await alert.confirm({
      title: `Make a new URL for ${hook.name}?`,
      description: "The old one stops working. Paste the new one into the sender.",
      confirmLabel: "Make new URL",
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
            confirmLabel: hook.signed ? "Make new secret" : "Require signature",
          }
        : {
            title: `Stop checking signatures for ${hook.name}?`,
            description: "Anyone with the URL can start the bot again, signed or not.",
            destructive: true,
            confirmLabel: "Stop checking signatures",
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
      confirmLabel: "Delete webhook",
    })

    if (!remove) return

    command.mutate(async () => {
      await agent.call("deleteWebhook", [{ id: hook.id }])
    })
  }

  return (
    <div className="grid gap-3">
      <WebhookList
        hooks={hooks}
        failed={list.isError}
        retrying={list.isFetching}
        onRetry={() => void list.refetch()}
        onNew={() => setCreating(true)}
      >
        {hooks?.map((hook) => (
          <WebhookRow
            key={hook.id}
            botId={bot.id}
            hook={hook}
            busy={command.isPending}
            onFilters={() => setFiltering(hook)}
            onPasteSecret={() => setPasting(hook)}
            onRotate={() => void onRotate(hook)}
            onSigning={(signed) => void onSigning(hook, signed)}
            onDelete={() => void onDelete(hook)}
          />
        ))}
      </WebhookList>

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
      <WebhookSetupDialog
        created={shown}
        onClose={() => setShown(null)}
        onSecret={async (hook, secret) => {
          await saveSenderSecret(hook, secret)
          setShown(null)
        }}
      />
      <WebhookFiltersDialog
        hook={filtering}
        onClose={() => setFiltering(null)}
        onSave={saveFilters}
      />
      <Dialog open={pasting !== null} onOpenChange={(next) => !next && setPasting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Signing secret for {pasting?.name}</DialogTitle>
            <DialogDescription>
              Copy it from the webhook's page in{" "}
              {pasting ? WEBHOOK_PRESETS[pasting.preset].label : ""}.
            </DialogDescription>
          </DialogHeader>
          {pasting ? (
            <PasteSecretForm
              hook={pasting}
              onSave={async (secret) => {
                await saveSenderSecret(pasting, secret)
                setPasting(null)
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The list's state: loading, failed (with a retry), empty (with the create action), or rows. */
function WebhookList({
  hooks,
  failed,
  retrying,
  onRetry,
  onNew,
  children,
}: {
  hooks: Webhook[] | null
  failed: boolean
  retrying: boolean
  onRetry: () => void
  onNew: () => void
  children: ReactNode
}) {
  if (!hooks && failed) {
    return <ErrorState message="Couldn't load webhooks." onRetry={onRetry} retrying={retrying} />
  }

  if (!hooks) return <LoadingState>Loading webhooks…</LoadingState>

  if (hooks.length === 0) {
    return (
      <EmptyState
        title="No webhooks yet"
        description="A webhook is a secret URL that wakes this bot when another service sends to it: GitHub, Linear, Stripe or anything that can POST."
        action={
          <Button onClick={onNew}>
            <Plus aria-hidden="true" /> New webhook
          </Button>
        }
      />
    )
  }

  return (
    <>
      <SettingsList>{children}</SettingsList>
      <Button variant="outline" className="justify-self-start" onClick={onNew}>
        <Plus aria-hidden="true" /> New webhook
      </Button>
    </>
  )
}

/** One webhook: its sender, filters, instruction, deliveries and actions. */
function WebhookRow({
  botId,
  hook,
  busy,
  onFilters,
  onPasteSecret,
  onRotate,
  onSigning,
  onDelete,
}: {
  botId: Bot["id"]
  hook: Webhook
  busy: boolean
  onFilters: () => void
  onPasteSecret: () => void
  onRotate: () => void
  onSigning: (signed: boolean) => void
  onDelete: () => void
}) {
  const sender = WEBHOOK_PRESETS[hook.preset]
  const filters = filterCount(hook.filters)

  return (
    <li>
      <SettingsRow
        icon={<WebhookIcon aria-hidden="true" />}
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 truncate" title={hook.name}>
              {hook.name}
            </span>
            {hook.preset === "custom" ? null : <Badge variant="outline">{sender.label}</Badge>}
            {hook.signed ? (
              <Badge variant="secondary">
                <ShieldCheck aria-hidden="true" /> Signed
              </Badge>
            ) : null}
            {sender.senderSecret && !hook.signed ? (
              <Badge variant="destructive">Needs its signing secret</Badge>
            ) : null}
            {filters > 0 ? (
              <Badge variant="outline">
                {filters} {filters === 1 ? "filter" : "filters"}
              </Badge>
            ) : null}
          </span>
        }
        description={hook.instruction}
        status={
          hook.lastAt ? (
            <>
              Last delivery{" "}
              <time dateTime={new Date(hook.lastAt).toISOString()} title={fullTime(hook.lastAt)}>
                {timeAgo(hook.lastAt)}
              </time>
            </>
          ) : (
            "No deliveries yet"
          )
        }
      >
        <div className="mt-3 grid gap-2 sm:pl-7">
          <DeliveriesLog botId={botId} hook={hook} />
          <div className="-ml-2.5 flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              render={
                <Link to="/bots/$botId" params={{ botId }} search={{ thread: hook.threadId }} />
              }
            >
              Open chat
            </Button>
            <Button disabled={busy} size="sm" variant="ghost" onClick={onFilters}>
              Filters…
            </Button>
            <Button disabled={busy} size="sm" variant="ghost" onClick={onRotate}>
              Make new URL…
            </Button>
            {sender.senderSecret ? (
              <Button disabled={busy} size="sm" variant="ghost" onClick={onPasteSecret}>
                {hook.signed ? "Replace signing secret…" : "Paste signing secret…"}
              </Button>
            ) : (
              <Button disabled={busy} size="sm" variant="ghost" onClick={() => onSigning(true)}>
                {hook.signed ? "Make new signing secret…" : "Require signature…"}
              </Button>
            )}
            {hook.signed && !sender.senderSecret ? (
              <Button disabled={busy} size="sm" variant="ghost" onClick={() => onSigning(false)}>
                Stop checking signatures…
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              disabled={busy}
              onClick={onDelete}
            >
              Delete…
            </Button>
          </div>
        </div>
      </SettingsRow>
    </li>
  )
}

/** The create form's values. */
interface WebhookDraft {
  name: string
  instruction: string
  signed: boolean
  preset: WebhookPreset
}

const EMPTY_DRAFT: WebhookDraft = { name: "", instruction: "", signed: false, preset: "custom" }

function CreateWebhookDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  onCreate: (input: WebhookDraft) => Promise<void>
}) {
  const create = useActionMutation({
    mutationFn: onCreate,
    loadingMessage: "Creating webhook…",
    successMessage: "Webhook created",
    errorMessage: "Could not create webhook",
  })

  const busy = create.isPending

  const form = useAppForm({
    defaultValues: EMPTY_DRAFT,
    onSubmit: async ({ value, formApi }) => {
      await create.mutateAsync({
        ...value,
        name: value.name.trim(),
        instruction: value.instruction.trim(),
        // A sender that makes its own secret is signed once the user pastes it.
        signed: value.signed && !WEBHOOK_PRESETS[value.preset].senderSecret,
      })
      formApi.reset()
    },
  })

  /** Fills the preset's name and instruction where the user has not typed their own. */
  function pickPreset(next: WebhookPreset) {
    const previous = WEBHOOK_PRESETS[form.getFieldValue("preset")]
    const preset = WEBHOOK_PRESETS[next]
    const name = form.getFieldValue("name")
    const instruction = form.getFieldValue("instruction")

    form.setFieldValue("preset", next)

    if (!name || name === previous.name) form.setFieldValue("name", preset.name)

    if (!instruction || instruction === previous.instruction) {
      form.setFieldValue("instruction", preset.instruction)
    }

    form.setFieldValue("signed", next === "github")
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New webhook</DialogTitle>
          <DialogDescription>
            Each delivery runs in this webhook's own chat, unless a chat follows the pull request or
            issue it is about. While you are away the bot only reads; anything that needs your OK is
            skipped.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <form.Subscribe selector={(state) => state.values.preset}>
            {(preset) => (
              <div className="grid gap-2">
                <Label>Sender</Label>
                <SegmentedControl
                  aria-label="Sender"
                  value={preset}
                  onValueChange={(value) => {
                    const picked = WebhookPresets.safeParse(value)

                    if (picked.success) pickPreset(picked.data)
                  }}
                  className="justify-self-start"
                >
                  {WebhookPresets.options.map((option) => (
                    <SegmentedControlItem key={option} value={option} disabled={busy}>
                      {WEBHOOK_PRESETS[option].label}
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </div>
            )}
          </form.Subscribe>
          <form.AppField name="name" validators={{ onBlur: CreateWebhookInput.shape.name }}>
            {(field) => (
              <field.TextField
                label="Name"
                maxLength={80}
                placeholder="Deploys"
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
                  placeholder="Summarise what arrived in one line and flag anything that needs me."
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
          <form.Subscribe selector={(state) => state.values.preset}>
            {(preset) =>
              WEBHOOK_PRESETS[preset].senderSecret ? (
                <p className="text-xs text-muted-foreground">
                  {WEBHOOK_PRESETS[preset].label} makes the signing secret. After you add the
                  webhook there, paste its secret here; until then deliveries are turned away.
                </p>
              ) : (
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
              )
            }
          </form.Subscribe>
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

/** How one delivery outcome shows: its words and dot tone. */
interface DeliveryLook {
  label: string
  tone: StatusTone
}

const DELIVERY_OUTCOME = {
  accepted: { label: "Ran", tone: "success" },
  linked: { label: "Went to the chat that follows it", tone: "success" },
  duplicate: { label: "Repeat, ignored", tone: "neutral" },
  ignored: { label: "Ignored", tone: "neutral" },
  busy: { label: "Busy, sender told to retry", tone: "warning" },
  paused: { label: "Skipped: the bot was paused", tone: "neutral" },
  unsigned: { label: "Rejected: not signed", tone: "failure" },
  bad_signature: { label: "Rejected: wrong signature", tone: "failure" },
  stale: { label: "Rejected: too old to trust", tone: "failure" },
} satisfies Record<WebhookDelivery["outcome"], DeliveryLook>

/** The newest delivery's outcome, and the recent ones on demand, each run linking to the chat. */
function DeliveriesLog({ botId, hook }: { botId: Bot["id"]; hook: Webhook }) {
  const { deliveries } = hook
  const [last] = deliveries

  if (!last) return null

  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex w-fit cursor-pointer items-center gap-2 rounded-xs outline-none select-none hover:text-foreground focus-visible:focus-ring">
        <StatusDot tone={DELIVERY_OUTCOME[last.outcome].tone} />
        <span>
          Last delivery: {DELIVERY_OUTCOME[last.outcome].label},{" "}
          <time dateTime={new Date(last.at).toISOString()} title={fullTime(last.at)}>
            {timeAgo(last.at)}
          </time>
        </span>
      </summary>
      <ul className="mt-2 grid gap-1 pl-4">
        {deliveries.map((delivery) => (
          <li key={delivery.id} className="flex flex-wrap items-center gap-2">
            <StatusDot tone={DELIVERY_OUTCOME[delivery.outcome].tone} />
            <span>
              <time dateTime={new Date(delivery.at).toISOString()} title={fullTime(delivery.at)}>
                {timeAgo(delivery.at)}
              </time>{" "}
              · {DELIVERY_OUTCOME[delivery.outcome].label}
              {delivery.reason ? ` · ${delivery.reason}` : ""}
            </span>
            {delivery.outcome === "accepted" ? (
              <Link
                to="/bots/$botId"
                params={{ botId }}
                search={{ thread: hook.threadId }}
                className={QUIET_LINK}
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
