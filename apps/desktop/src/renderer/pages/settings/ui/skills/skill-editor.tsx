import type { Skill } from "@kriyabot/protocol/hub-socket"
import { toSkillMd } from "@kriyabot/skills/skill-md"
import { useSelector } from "@tanstack/react-form"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Loader2 } from "@/shared/ui/icons"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"

/** What a new skill starts as in the editor. */
const NEW_SKILL = `---
name: my-skill
description: What this skill does, and when a bot should use it.
---

# My skill

The steps or rules the bot follows when this skill applies.
`

/** The skill the editor window shows: a new one, an existing one, or none (closed). */
export type SkillEditing = { kind: "new" } | { kind: "edit"; skill: Skill } | null

/** A library skill as the SKILL.md parts (its other files stay as they are). */
const skillDoc = (skill: Skill) => ({
  name: skill.name,
  description: skill.description,
  body: skill.body,
})

/** The skill window: its SKILL.md, previewed or edited, and Save. */
export function SkillEditor({ editing, onClose }: { editing: SkillEditing; onClose: () => void }) {
  const initial = editing?.kind === "edit" ? toSkillMd(skillDoc(editing.skill)) : NEW_SKILL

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
  editing: NonNullable<SkillEditing>
  onClose: () => void
}) {
  const { actions } = useHubActions()

  const save = useActionMutation({
    mutationFn: (body: string) =>
      actions.saveSkill(body, editing.kind === "edit" ? editing.skill.id : undefined),
    onSuccess: onClose,
    successMessage: "Skill saved",
    errorMessage: "Could not save skill",
  })

  const form = useAppForm({
    defaultValues: { markdown: initial },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value.markdown)
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)

  const saving = save.isPending
  const isNew = editing.kind === "new"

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
