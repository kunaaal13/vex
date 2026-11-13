import type { Skill } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { Download, Plus, Sparkles } from "@/shared/ui/icons"
import { SettingsCard, SettingsEmptyState, SettingsSection } from "@/shared/ui/settings-panel"

import { SettingsHeader } from "../settings-layout"
import { AddSkillsDialog } from "./add-skills-dialog"
import { SkillEditor, type SkillEditing } from "./skill-editor"
import { SkillRow } from "./skill-row"

/** The user's skill library: write, import or edit skills, and choose which reach every bot. */
export function SkillsPage() {
  const alert = useAlert()
  const { userId, actions } = useHubActions()
  const library = useQuery(hubQueries.skills(userId))
  const bots = useQuery(hubQueries.bots(userId))

  // The switch flips at once; a failed write flips it back.
  const globalChange = useActionMutation({
    mutationFn: ({ id, global }: { id: number; global: boolean }) =>
      actions.setSkillGlobal(id, global),
    optimistic: {
      queryKey: hubQueries.skills(userId).queryKey,
      update: (skills: Skill[] | undefined, { id, global }) =>
        skills?.map((skill) => (skill.id === id ? { ...skill, global } : skill)),
    },
    errorMessage: "Could not update skill",
  })

  const deletion = useActionMutation({
    mutationFn: actions.deleteSkill,
    loadingMessage: "Deleting skill…",
    successMessage: "Skill deleted",
    errorMessage: "Could not delete skill",
  })

  const [editing, setEditing] = useState<SkillEditing>(null)
  const [importing, setImporting] = useState(false)

  const skills = library.data ?? null
  const failure = library.error

  const botsWith = (skill: Skill) =>
    bots.data?.filter((bot) => bot.skillIds.includes(skill.id)).length ?? 0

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
              <Download aria-hidden="true" /> Add skills
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing({ kind: "new" })}>
              <Plus aria-hidden="true" /> New skill
            </Button>
          </>
        }
      >
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(failure, "Could not load skills. Try again.")}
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
      <AddSkillsDialog open={importing} onClose={() => setImporting(false)} />
    </>
  )
}
