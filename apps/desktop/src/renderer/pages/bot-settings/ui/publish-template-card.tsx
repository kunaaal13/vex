import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import {
  TEMPLATE_CATEGORIES,
  TemplateCategory,
  type TemplateListing,
} from "@vex/core/templates/template-schema"
import { errorMessage } from "@vex/core/utils/errors"
import { z } from "zod"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { resetIfUnchanged } from "@/shared/lib/form-reset"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"

const CATEGORY_ITEMS = TEMPLATE_CATEGORIES.map((category) => ({
  value: category,
  label: category,
}))

const PROMPT_SLOTS = [0, 1, 2] as const

/** The publish button's words: what it is doing, or what pressing it will do. */
function submitLabel(saving: boolean, published: boolean): string {
  if (saving) return "Publishing…"

  return published ? "Update template" : "Publish template"
}

/**
 * "Publish as template" for a bot's settings: shares the bot's role, look, engine, its own
 * skills, its directory MCP servers and its routines with everyone on this Vex. Its memory,
 * chats, webhooks, keys and custom servers stay private. Publishing again updates the template.
 */
export function PublishTemplateCard({ bot }: { bot: Bot }) {
  const { userId, actions } = useHubActions()
  const alert = useAlert()
  const publication = useQuery(hubQueries.publishedTemplate(userId, bot.id))

  const publish = useActionMutation({
    mutationFn: actions.publishTemplate,
    loadingMessage: "Publishing template…",
    successMessage: "Template published",
    errorMessage: "Could not publish template",
  })

  const unpublish = useActionMutation({
    mutationFn: actions.unpublishTemplate,
    loadingMessage: "Unpublishing template…",
    successMessage: "Template unpublished",
    errorMessage: "Could not unpublish template",
  })

  const published = publication.data

  const form = useAppForm({
    defaultValues: {
      category: TemplateCategory.parse(published?.category ?? "Personal"),
      tagline: published?.tagline ?? "",
      description: published?.description ?? "",
      starterPrompts: PROMPT_SLOTS.map(
        (slot) => (published?.starterPrompts ?? bot.starterPrompts)[slot] ?? "",
      ),
    },
    onSubmit: async ({ value, formApi }) => {
      await publish.mutateAsync({
        botId: bot.id,
        ...value,
        starterPrompts: value.starterPrompts.flatMap((prompt) => {
          const trimmed = prompt.trim()

          return trimmed ? [trimmed] : []
        }),
      })

      resetIfUnchanged(formApi, value)
    },
  })

  const saving = publish.isPending

  async function onUnpublish(template: TemplateListing) {
    const confirmed = await alert.confirm({
      title: `Unpublish ${template.name}?`,
      description:
        "It leaves the gallery for everyone. Bots people already added from it keep working.",
      confirmLabel: "Unpublish template",
      destructive: true,
    })

    if (!confirmed) return

    unpublish.mutate(template.id)
  }

  if (publication.isError && publication.data === undefined) {
    return (
      <ErrorState
        message="Couldn't load this bot's template."
        onRetry={() => void publication.refetch()}
        retrying={publication.isFetching}
      />
    )
  }

  if (publication.isPending) return <LoadingState>Loading template…</LoadingState>

  return (
    <div className="grid gap-12">
      <div className="grid gap-8">
        <form
          key={bot.id}
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <fieldset className="grid gap-6" disabled={saving}>
            <form.Field name="category">
              {(field) => (
                <div className="grid gap-2">
                  <Label htmlFor="template-category">Category</Label>
                  <Select
                    value={field.state.value}
                    items={CATEGORY_ITEMS}
                    onValueChange={(next) => {
                      const picked = TemplateCategory.safeParse(next)

                      if (picked.success) field.handleChange(picked.data)
                    }}
                  >
                    <SelectTrigger id="template-category" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CATEGORY_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </form.Field>
            <form.AppField
              name="tagline"
              validators={{ onBlur: z.string().trim().min(1).max(120) }}
            >
              {(field) => (
                <field.TextField
                  label="Tagline"
                  maxLength={120}
                  required
                  placeholder="One line on what it does"
                />
              )}
            </form.AppField>
            <form.AppField
              name="description"
              validators={{ onBlur: z.string().trim().min(1).max(2000) }}
            >
              {(field) => (
                <field.Textarea
                  label="Description"
                  rows={4}
                  maxLength={2000}
                  required
                  placeholder="What it does, what to give it, what comes back"
                />
              )}
            </form.AppField>
            <fieldset className="grid gap-2">
              <Label render={<legend />} className="mb-2">
                Starter prompts
              </Label>
              {PROMPT_SLOTS.map((slot) => (
                <form.Field key={slot} name={`starterPrompts[${slot}]`}>
                  {(field) => (
                    <Input
                      name={field.name}
                      aria-label={`Starter prompt ${slot + 1}`}
                      maxLength={300}
                      placeholder="An example first message"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                  )}
                </form.Field>
              ))}
            </fieldset>
            <Button type="submit" size="lg" className="w-full" disabled={saving}>
              {submitLabel(saving, published !== null)}
            </Button>
          </fieldset>
        </form>
        <p className="text-center text-md text-muted-foreground">
          <Link to="/bots/gallery" className={QUIET_LINK}>
            See it in the gallery
          </Link>
        </p>
      </div>
      {published ? (
        <SettingsSection title="Published" className="not-first:mt-0">
          <SettingsCard>
            <SettingsRow
              title="Unpublish template"
              description="It leaves the gallery; bots people already added keep working."
              control={
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  disabled={unpublish.isPending || saving}
                  onClick={() => void onUnpublish(published)}
                >
                  Unpublish
                </Button>
              }
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </div>
  )
}
