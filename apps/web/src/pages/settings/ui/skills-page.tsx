import type { Skill } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { toSkillMd } from "@kriyabot/skills/skill-md"
import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { Download, Loader2, MoreHorizontal, Eye, Plus, Sparkles, Trash2 } from "lucide-react"
import { useState } from "react"
import { z } from "zod"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { SkillLogo, skillOrigin } from "@/shared/ui/catalog-card"
import { Delayed } from "@/shared/ui/delayed"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

import { SettingsHeader } from "./settings-layout"

/** What a new skill starts as in the editor. */
const NEW_SKILL = `---
name: my-skill
description: What this skill does, and when a bot should use it.
---

# My skill

The steps or rules the bot follows when this skill applies.
`

type Editing = { kind: "new" } | { kind: "edit"; skill: Skill } | null

/** The user's skill library: write, import or edit skills, and choose which reach every bot. */
export function SkillsPage() {
  const alert = useAlert()

  const { userId, actions } = useHubActions()

  const library = useQuery(hubQueries.skills(userId))

  const bots = useQuery(hubQueries.bots(userId))

  const [editing, setEditing] = useState<Editing>(null)

  const [importing, setImporting] = useState(false)

  const globalChange = useActionMutation({
    successMessage: "Skill availability updated",
    errorMessage: "Could not update skill",
    mutationFn: ({ id, global }: { id: number; global: boolean }) =>
      actions.setSkillGlobal(id, global),
  })

  const deletion = useActionMutation({
    mutationFn: actions.deleteSkill,
    loadingMessage: "Deleting skill…",
    successMessage: "Skill deleted",
    errorMessage: "Could not delete skill",
  })

  const skills = library.data ?? null

  const botsWith = (skill: Skill) =>
    bots.data?.filter((bot) => bot.skillIds.includes(skill.id)).length ?? 0

  const failure = library.error

  async function onDelete(skill: Skill) {
    const remove = await alert.confirm({
      title: `Delete the ${skill.name} skill?`,
      description: "Bots that use it lose it.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    deletion.mutate(skill.id)
  }

  return (
    <>
      <SettingsHeader
        title="Skills"
        description="Instructions bots follow for particular tasks. A bot sees each name and description, and loads the rest when a task matches."
      />

      <SettingsSection
        title="Your skills"
        action={
          <>
            <Button variant="ghost" size="sm" onClick={() => setImporting(true)}>
              <Download aria-hidden="true" /> Import
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing({ kind: "new" })}>
              <Plus aria-hidden="true" /> New skill
            </Button>
          </>
        }
      >
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(failure, "Could not update skills. Try again.")}
          </p>
        ) : null}
        {library.isPending ? (
          <Delayed>
            <SettingsEmptyState>Loading…</SettingsEmptyState>
          </Delayed>
        ) : null}
        {skills?.length === 0 ? (
          <SettingsEmptyState>
            No skills yet. Write one, import one from a GitHub link, or ask a bot to turn a chat
            into a skill.
          </SettingsEmptyState>
        ) : null}
        {skills && skills.length > 0 ? (
          <SettingsCard>
            {skills.map((skill) => (
              <SkillRow
                key={skill.id}
                skill={skill}
                usedBy={botsWith(skill)}
                pending={globalChange.isPending || deletion.isPending}
                onGlobal={(global) => globalChange.mutate({ id: skill.id, global })}
                onEdit={() => setEditing({ kind: "edit", skill })}
                onDelete={() => void onDelete(skill)}
              />
            ))}
          </SettingsCard>
        ) : null}
        <p className="flex items-center gap-1.5 px-1 pt-1 text-xs text-muted-foreground">
          <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
          Ask any bot to “turn this into a skill”; it drafts one and asks before saving.
        </p>
      </SettingsSection>

      <SkillEditor editing={editing} onClose={() => setEditing(null)} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
    </>
  )
}

/** One skill in the library: what it is, whether every bot gets it, and edit or delete. */
function SkillRow({
  skill,
  usedBy,
  pending,
  onGlobal,
  onEdit,
  onDelete,
}: {
  skill: Skill
  usedBy: number
  pending: boolean
  onGlobal: (global: boolean) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const origin = skillOrigin(skill.source)

  const reach = skill.global ? "On for every bot" : `On for ${usedBy} bot${usedBy === 1 ? "" : "s"}`

  return (
    <SettingsRow
      leading={<SkillLogo source={skill.source} />}
      title={skill.name}
      description={skill.description}
      status={`${origin} · ${reach}`}
      control={
        <>
          <Switch
            checked={skill.global}
            disabled={pending}
            onCheckedChange={onGlobal}
            aria-label={`Give ${skill.name} to every bot`}
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={`More for ${skill.name}`}
                />
              }
            >
              <MoreHorizontal aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onSelect={onEdit}>
                <Eye aria-hidden="true" />
                Open
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={pending} onSelect={onDelete}>
                <Trash2 aria-hidden="true" />
                Delete…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}

function SkillEditor({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const initial = editing?.kind === "edit" ? toSkillMd(editing.skill) : NEW_SKILL

  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[min(48rem,calc(100dvh-4rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        {editing ? (
          <SkillForm key={initial} initial={initial} editing={editing} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** The skill window's body: its SKILL.md, previewed or edited, and Save. */
function SkillForm({
  initial,
  editing,
  onClose,
}: {
  initial: string
  editing: NonNullable<Editing>
  onClose: () => void
}) {
  const { actions } = useHubActions()

  const save = useActionMutation({
    successMessage: "Skill saved",
    errorMessage: "Could not save skill",
    mutationFn: (body: string) =>
      actions.saveSkill(body, editing.kind === "edit" ? editing.skill.id : undefined),
    onSuccess: onClose,
  })

  const saving = save.isPending

  const isNew = editing.kind === "new"

  const form = useAppForm({
    defaultValues: { markdown: initial },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value.markdown)
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)

  useUnsavedChanges(dirty)

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <DialogHeader className="shrink-0 border-b border-border-light p-5 pb-4">
        <DialogTitle>{isNew ? "New skill" : editing.skill.name}</DialogTitle>
        <DialogDescription>
          {isNew
            ? "A SKILL.md: a --- block with a name and when to use it, then the instructions."
            : "What bots read when this skill applies. Switch to Edit to change it."}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <fieldset disabled={saving}>
          <form.Field name="markdown">
            {(field) => (
              <MarkdownEditor
                label="SKILL.md"
                value={field.state.value}
                onChange={field.handleChange}
                defaultMode={isNew ? "edit" : "preview"}
              />
            )}
          </form.Field>
        </fieldset>
      </div>
      <DialogFooter className="shrink-0 items-center border-t border-border-light px-5 py-3">
        <Button type="button" variant="ghost" onClick={onClose}>
          {dirty ? "Discard" : "Close"}
        </Button>
        <Button type="submit" disabled={saving || (!isNew && !dirty)}>
          {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          Save skill
        </Button>
      </DialogFooter>
    </form>
  )
}

function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { actions } = useHubActions()

  const importing = useActionMutation({
    mutationFn: actions.importSkill,
    onSuccess: onClose,
    loadingMessage: "Importing skill…",
    successMessage: "Skill imported",
    errorMessage: "Could not import skill",
  })

  const busy = importing.isPending

  const form = useAppForm({
    defaultValues: { url: "" },
    onSubmit: async ({ value, formApi }) => {
      await importing.mutateAsync(value.url)
      formApi.reset()
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          importing.reset()
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import a skill</DialogTitle>
          <DialogDescription>
            A GitHub link to a skill folder or its SKILL.md, or any public link to a SKILL.md.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <form.AppField name="url" validators={{ onBlur: z.url() }}>
            {(field) => (
              <field.TextField
                label="Link"
                type="url"
                placeholder="https://github.com/owner/repo/tree/main/skills/my-skill"
                required
                readOnly={busy}
              />
            )}
          </form.AppField>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              Import
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
