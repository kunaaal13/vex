import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import {
  TEMPLATE_CATEGORIES,
  TemplateCategory,
  type TemplateListing,
} from "@kriyabot/templates/template-schema"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { z } from "zod"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { resetIfUnchanged } from "@/shared/lib/form-reset"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { LayoutGrid } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { StatusChip } from "@/shared/ui/status-chip"

const CATEGORY_ITEMS = TEMPLATE_CATEGORIES.map((category) => ({
  value: category,
  label: category,
}))

const PROMPT_SLOTS = [0, 1, 2] as const

/** The publish button's words: what it is doing, or what pressing it will do. */
function submitLabel(saving: boolean, published: boolean): string {
  if (saving) return "Publishing…"

  return published ? "Update template" : "Publish as template"
}

/**
 * "Publish as template" for a bot's settings: shares the bot's role, look, engine, its own
 * skills, its directory MCP servers and its routines with everyone on this Kriyabot. Its memory,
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

  const error = publication.error
    ? errorMessage(publication.error, "Could not load template.")
    : null

  async function onUnpublish(template: TemplateListing) {
    const confirmed = await alert.confirm({
      title: `Unpublish ${template.name}?`,
      description:
        "It leaves the gallery for everyone. Bots people already added from it keep working.",
      confirmLabel: "Unpublish",
      destructive: true,
    })

    if (!confirmed) return

    unpublish.mutate(template.id)
  }

  if (publication.isPending) return null

  return (
    <SettingsSection
      title="Publish"
      action={
        <Button variant="ghost" size="sm" render={<Link to="/bots/gallery" />}>
          <LayoutGrid aria-hidden="true" />
          Gallery
        </Button>
      }
    >
      <SettingsCard>
        <SettingsRow
          title={published ? "Published in the gallery" : "Publish as template"}
          description="Everyone on this Kriya can add a copy: role, look, engine, this bot's own skills, its connectors from the directory, its routines and starter prompts. Memory, chats, webhooks, keys and custom servers stay private."
          control={published ? <StatusChip tone="success">Published</StatusChip> : null}
        />
        <form
          key={bot.id}
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <fieldset className="grid gap-4 px-3 py-3" disabled={saving}>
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
              <legend className="mb-2 text-md font-medium">Starter prompts</legend>
              {PROMPT_SLOTS.map((slot) => (
                <form.AppField key={slot} name={`starterPrompts[${slot}]`}>
                  {(field) => (
                    <field.TextField
                      label={`Starter prompt ${slot + 1}`}
                      maxLength={300}
                      placeholder="An example first message"
                    />
                  )}
                </form.AppField>
              ))}
            </fieldset>
            {error ? <p className="text-md text-destructive">{error}</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              {published ? (
                <Button
                  type="button"
                  variant="destructive-outline"
                  disabled={unpublish.isPending || saving}
                  onClick={() => void onUnpublish(published)}
                >
                  Unpublish
                </Button>
              ) : null}
              <Button type="submit" disabled={saving}>
                {submitLabel(saving, published !== null)}
              </Button>
            </div>
          </fieldset>
        </form>
      </SettingsCard>
    </SettingsSection>
  )
}
