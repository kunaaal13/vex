import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import {
  TEMPLATE_CATEGORIES,
  TemplateCategory,
  type TemplateListing,
} from "@kriyabot/templates/template-schema"
import { Link } from "@tanstack/react-router"
import { LayoutGrid } from "lucide-react"
import { type FormEvent, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { StatusChip } from "@/shared/ui/status-chip"
import { Textarea } from "@/shared/ui/textarea"

const CATEGORY_ITEMS = TEMPLATE_CATEGORIES.map((category) => ({
  value: category,
  label: category,
}))

const PROMPT_SLOTS = [0, 1, 2] as const

/** The three starter prompt fields, read back without the empty ones. */
function starterPromptsOf(form: FormData): string[] {
  return PROMPT_SLOTS.map((slot) => formText(form, `prompt-${slot}`).trim()).filter(Boolean)
}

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
  const { actions } = useHub()
  const alert = useAlert()
  const [published, setPublished] = useState<TemplateListing | null | undefined>(undefined)
  const [category, setCategory] = useState<TemplateCategory>("Personal")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true

    const show = (template: TemplateListing | null) => {
      if (!live) return

      setPublished(template)

      if (template) setCategory(template.category)
    }

    void actions.templateOfBot(bot.id).then(show, () => show(null))

    return () => {
      live = false
    }
  }, [actions, bot.id])

  async function onPublish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setSaving(true)
    setError(null)

    try {
      const template = await actions.publishTemplate({
        botId: bot.id,
        category,
        tagline: formText(form, "tagline"),
        description: formText(form, "description"),
        starterPrompts: starterPromptsOf(form),
      })

      setPublished(template)
    } catch (cause) {
      setError(errorMessage(cause, "Could not publish the template"))
    } finally {
      setSaving(false)
    }
  }

  async function onUnpublish(template: TemplateListing) {
    const confirmed = await alert.confirm({
      title: `Unpublish ${template.name}?`,
      description:
        "It leaves the gallery for everyone. Bots people already added from it keep working.",
      confirmLabel: "Unpublish",
      destructive: true,
    })

    if (!confirmed) return

    try {
      await actions.unpublishTemplate(template.id)
      setPublished(null)
    } catch (cause) {
      setError(errorMessage(cause, "Could not unpublish the template"))
    }
  }

  if (published === undefined) return null

  const prompts = published?.starterPrompts ?? bot.starterPrompts

  return (
    <SettingsSection
      title="Template"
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
          description="Everyone on this Kriyabot can add a copy: role, look, engine, this bot's own skills, its MCP servers from the directory, its routines and starter prompts. Memory, chats, webhooks, keys and custom servers stay private."
          control={published ? <StatusChip tone="success">Published</StatusChip> : null}
        />
        <form
          key={published?.updatedAt ?? "new"}
          className="grid gap-4 px-3 py-3"
          onSubmit={(event) => void onPublish(event)}
        >
          <div className="grid gap-2">
            <Label htmlFor="template-category">Category</Label>
            <Select
              value={category}
              items={CATEGORY_ITEMS}
              onValueChange={(next) => {
                const picked = TemplateCategory.safeParse(next)

                if (picked.success) setCategory(picked.data)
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
          <div className="grid gap-2">
            <Label htmlFor="template-tagline">Tagline</Label>
            <Input
              id="template-tagline"
              name="tagline"
              maxLength={120}
              required
              defaultValue={published?.tagline ?? ""}
              placeholder="One line on what it does"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="template-description">Description</Label>
            <Textarea
              id="template-description"
              name="description"
              rows={4}
              maxLength={2000}
              required
              defaultValue={published?.description ?? ""}
              placeholder="What it does, what to give it, what comes back"
            />
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-md font-medium">Starter prompts</legend>
            {PROMPT_SLOTS.map((slot) => (
              <Input
                key={slot}
                name={`prompt-${slot}`}
                aria-label={`Starter prompt ${slot + 1}`}
                maxLength={300}
                defaultValue={prompts[slot] ?? ""}
                placeholder="An example first message"
              />
            ))}
          </fieldset>
          {error ? <p className="text-md text-destructive">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {published ? (
              <Button
                type="button"
                variant="destructive-outline"
                onClick={() => void onUnpublish(published)}
              >
                Unpublish
              </Button>
            ) : null}
            <Button type="submit" disabled={saving}>
              {submitLabel(saving, published !== null)}
            </Button>
          </div>
        </form>
      </SettingsCard>
    </SettingsSection>
  )
}
