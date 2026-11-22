import type { Webhook, WebhookFilters } from "@vex/core/triggers/schema"
import { WEBHOOK_PRESETS } from "@vex/core/triggers/webhook-presets"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Loader2 } from "@/shared/ui/icons"

import { eventsText, matchText, parseEvents, parseMatch } from "../model/webhook-filters-text"

/** Example event types per sender, for the field's placeholder. */
const EVENT_EXAMPLES = {
  custom: "deploy, deploy.failed",
  github: "pull_request, workflow_run.completed",
  linear: "Issue, Comment.create",
  stripe: "invoice.payment_failed",
} satisfies Record<Webhook["preset"], string>

/**
 * Which deliveries a webhook acts on: an allow-list of event types and JSON-Pointer equality
 * filters. Deliveries left out are logged with the reason and answered 200.
 */
export function WebhookFiltersDialog({
  hook,
  onClose,
  onSave,
}: {
  hook: Webhook | null
  onClose: () => void
  onSave: (hook: Webhook, filters: WebhookFilters) => Promise<void>
}) {
  return (
    <Dialog open={hook !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Filters for {hook?.name}</DialogTitle>
          <DialogDescription>
            Only deliveries that pass every filter run. The rest are logged as ignored, with the
            reason.
          </DialogDescription>
        </DialogHeader>
        {hook ? <FiltersForm key={hook.id} hook={hook} onSave={onSave} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function FiltersForm({
  hook,
  onSave,
  onClose,
}: {
  hook: Webhook
  onSave: (hook: Webhook, filters: WebhookFilters) => Promise<void>
  onClose: () => void
}) {
  const save = useActionMutation({
    mutationFn: (filters: WebhookFilters) => onSave(hook, filters),
    onSuccess: onClose,
    successMessage: "Filters saved",
    errorMessage: "Could not save the filters",
  })

  const form = useAppForm({
    defaultValues: { events: eventsText(hook.filters), match: matchText(hook.filters) },
    onSubmit: async ({ value }) => {
      const match = parseMatch(value.match)

      if ("badLine" in match) return

      await save.mutateAsync({ events: parseEvents(value.events), match: match.filters })
    },
  })

  const busy = save.isPending

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <div className="grid gap-1.5">
        <form.AppField name="events">
          {(field) => (
            <field.TextField
              label="Event types"
              placeholder={EVENT_EXAMPLES[hook.preset]}
              readOnly={busy}
            />
          )}
        </form.AppField>
        <p className="text-xs text-muted-foreground">
          Leave empty for every event. A type, or <code>type.action</code> for one action. Read from{" "}
          {WEBHOOK_PRESETS[hook.preset].eventSource}.
        </p>
      </div>
      <div className="grid gap-1.5">
        <form.AppField
          name="match"
          validators={{
            onBlur: ({ value }) => {
              const match = parseMatch(value)

              return "badLine" in match
                ? `Line ${match.badLine} is not "/pointer = value"`
                : undefined
            },
          }}
        >
          {(field) => (
            <field.Textarea
              label="Fields that must match"
              rows={4}
              placeholder={'/action = "completed"\n/workflow_run/conclusion = "failure"'}
              readOnly={busy}
            />
          )}
        </form.AppField>
        <p className="text-xs text-muted-foreground">
          One per line: a JSON Pointer into the body, then <code>=</code> and the exact value.
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : null}
          Save filters
        </Button>
      </div>
    </form>
  )
}
