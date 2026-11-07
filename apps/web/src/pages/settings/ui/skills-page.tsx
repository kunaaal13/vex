import type { Skill } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { toSkillMd } from "@kriyabot/skills/skill-md"
import { Download, Loader2, MoreHorizontal, Eye, Plus, Sparkles, Trash2 } from "lucide-react"
import { type FormEvent, useCallback, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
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
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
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
  const { state, actions } = useHub()
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [importing, setImporting] = useState(false)

  const reload = useCallback(async () => setSkills(await actions.listSkills()), [actions])

  useEffect(() => {
    void actions.listSkills().then(setSkills)
  }, [actions])

  const botsWith = (skill: Skill) =>
    state.bots?.filter((bot) => bot.skillIds.includes(skill.id)).length ?? 0

  async function onGlobal(skill: Skill, global: boolean) {
    await actions.setSkillGlobal(skill.id, global)
    await reload()
  }

  async function onDelete(skill: Skill) {
    const remove = await alert.confirm({
      title: `Delete the ${skill.name} skill?`,
      description: "Bots that use it lose it.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    await actions.deleteSkill(skill.id)
    await reload()
  }

  return (
    <>
      <SettingsHeader
        karta="Help me write a skill for one of my bots"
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
        {skills === null ? (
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
                onGlobal={(global) => void onGlobal(skill, global)}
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

      <SkillEditor
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={() => void reload()}
      />
      <ImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => void reload()}
      />
    </>
  )
}

/** One skill in the library: what it is, whether every bot gets it, and edit or delete. */
function SkillRow({
  skill,
  usedBy,
  onGlobal,
  onEdit,
  onDelete,
}: {
  skill: Skill
  usedBy: number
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
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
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

function SkillEditor({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing
  onClose: () => void
  onSaved: () => void
}) {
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
          <SkillForm
            key={initial}
            initial={initial}
            editing={editing}
            onClose={onClose}
            onSaved={onSaved}
          />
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
  onSaved,
}: {
  initial: string
  editing: NonNullable<Editing>
  onClose: () => void
  onSaved: () => void
}) {
  const { actions } = useHub()
  const [markdown, setMarkdown] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isNew = editing.kind === "new"
  const dirty = markdown !== initial

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError(null)

    try {
      await actions.saveSkill(markdown, editing.kind === "edit" ? editing.skill.id : undefined)
      onSaved()
      onClose()
    } catch (cause) {
      setError(errorMessage(cause, "Could not save the skill"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void onSubmit(event)}>
      <DialogHeader className="shrink-0 border-b border-border-light p-5 pb-4">
        <DialogTitle>{isNew ? "New skill" : editing.skill.name}</DialogTitle>
        <DialogDescription>
          {isNew
            ? "A SKILL.md: a --- block with a name and when to use it, then the instructions."
            : "What bots read when this skill applies. Switch to Edit to change it."}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <MarkdownEditor
          label="SKILL.md"
          value={markdown}
          onChange={setMarkdown}
          defaultMode={isNew ? "edit" : "preview"}
        />
      </div>
      <DialogFooter className="shrink-0 items-center border-t border-border-light px-5 py-3">
        {error ? (
          <p className="mr-auto text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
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

function ImportDialog({
  open,
  onClose,
  onImported,
}: {
  open: boolean
  onClose: () => void
  onImported: () => void
}) {
  const { actions } = useHub()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)

    try {
      await actions.importSkill(formText(new FormData(event.currentTarget), "url"))
      onImported()
      onClose()
    } catch (cause) {
      setError(errorMessage(cause, "Could not import the skill"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setError(null)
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
        <form className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
          <div className="grid gap-2">
            <Label htmlFor="skill-url">Link</Label>
            <Input
              id="skill-url"
              name="url"
              type="url"
              placeholder="https://github.com/owner/repo/tree/main/skills/my-skill"
              required
            />
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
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
