import { Loader2 } from "lucide-react"
import { z } from "zod"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

/** Imports a skill from a GitHub folder or any public SKILL.md link. */
export function ImportSkillDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { actions } = useHubActions()
  const importing = useActionMutation({
    mutationFn: actions.importSkill,
    onSuccess: onClose,
    loadingMessage: "Importing skill…",
    successMessage: "Skill imported",
    errorMessage: "Could not import skill",
  })
  const form = useAppForm({
    defaultValues: { url: "" },
    onSubmit: async ({ value, formApi }) => {
      await importing.mutateAsync(value.url)
      formApi.reset()
    },
  })

  const busy = importing.isPending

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
