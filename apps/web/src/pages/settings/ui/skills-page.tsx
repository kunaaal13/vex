import type { Skill } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { toSkillMd } from "@kriyabot/skills/skill-md"
import { Download, Loader2, Plus, Sparkles } from "lucide-react"
import { type FormEvent, useCallback, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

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
        title="Skills"
        description="Written instructions bots follow for particular tasks. A bot sees each skill's name and description, and loads the full instructions when a task matches."
        action={
          <span className="flex gap-2">
            <Button variant="outline" onClick={() => setImporting(true)}>
              <Download aria-hidden="true" /> Import
            </Button>
            <Button onClick={() => setEditing({ kind: "new" })}>
              <Plus aria-hidden="true" /> New skill
            </Button>
          </span>
        }
      />

      <p className="mb-6 flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
        <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          Or ask any bot to <span className="text-foreground">turn this into a skill</span>. It
          drafts one following the writing-for-agents skill and asks before saving it.
        </span>
      </p>

      {skills === null ? (
        <Delayed>
          <p className="text-sm text-muted-foreground">Loading…</p>
        </Delayed>
      ) : null}
      {skills?.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No skills yet.
        </p>
      ) : null}
      {skills && skills.length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {skills.map((skill) => (
            <li key={skill.id} className="grid gap-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="grid min-w-0 gap-1">
                  <code className="text-sm font-medium">{skill.name}</code>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{skill.description}</p>
                </div>
                <span className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing({ kind: "edit", skill })}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => void onDelete(skill)}
                  >
                    Delete
                  </Button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    checked={skill.global}
                    onChange={(event) => void onGlobal(skill, event.target.checked)}
                  />
                  All bots
                </label>
                {skill.global ? null : (
                  <Badge variant="outline">
                    {botsWith(skill)} bot{botsWith(skill) === 1 ? "" : "s"}
                  </Badge>
                )}
                {skill.source ? <span className="truncate">From {skill.source}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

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

function SkillEditor({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing
  onClose: () => void
  onSaved: () => void
}) {
  const { actions } = useHub()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const initial = editing?.kind === "edit" ? toSkillMd(editing.skill) : NEW_SKILL

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError(null)

    try {
      await actions.saveSkill(
        formText(new FormData(event.currentTarget), "markdown"),
        editing?.kind === "edit" ? editing.skill.id : undefined,
      )
      onSaved()
      onClose()
    } catch (cause) {
      setError(errorMessage(cause, "Could not save the skill"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {editing?.kind === "edit" ? `Edit ${editing.skill.name}` : "New skill"}
          </DialogTitle>
          <DialogDescription>
            A SKILL.md: a --- block with a name and a description of when to use it, then the
            instructions in markdown.
          </DialogDescription>
        </DialogHeader>
        <form key={initial} className="grid gap-4" onSubmit={(event) => void onSubmit(event)}>
          <Textarea
            name="markdown"
            aria-label="SKILL.md"
            defaultValue={initial}
            spellCheck={false}
            className="h-[55svh] resize-none font-mono text-xs leading-relaxed"
            required
          />
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              Save skill
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
