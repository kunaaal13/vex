import type { FoundSkillPreview, SkillPreview } from "@vex/core/skills/schema"
import { cn } from "cn"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { ChevronRight, FileText, Loader2, ShieldAlert } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { Markdown } from "@/shared/ui/markdown"
import { Switch } from "@/shared/ui/switch"

/** One install status as a badge. */
interface StatusBadge {
  label: string
  tone: "secondary" | "outline"
}

/** Each status's badge: what installing does to the library. */
const STATUS = {
  new: { label: "New", tone: "secondary" },
  changed: { label: "Replaces yours", tone: "outline" },
  installed: { label: "Installed", tone: "outline" },
} satisfies Record<FoundSkillPreview["status"], StatusBadge>

/**
 * Adds skills in two steps: paste where they are (an npx skills add command, a GitHub repo or link,
 * or a site), then read what was found and tick what to install. Installing fetches the same
 * version again and refuses anything that changed since.
 */
export function AddSkillsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [preview, setPreview] = useState<SkillPreview | null>(null)

  function close() {
    setPreview(null)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto overscroll-contain sm:max-w-2xl">
        {preview ? (
          <ReviewSkills preview={preview} onBack={() => setPreview(null)} onDone={close} />
        ) : (
          <FindSkills onFound={setPreview} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Step 1: where the skills are. Nothing is installed or run. */
function FindSkills({ onFound }: { onFound: (preview: SkillPreview) => void }) {
  const { actions } = useHubActions()

  const finding = useActionMutation({
    mutationFn: actions.previewSkills,
    onSuccess: onFound,
    errorMessage: "Could not read skills from there",
  })

  const form = useAppForm({
    defaultValues: { input: "" },
    onSubmit: async ({ value }) => {
      await finding.mutateAsync(value.input.trim())
    },
  })

  const busy = finding.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add skills</DialogTitle>
        <DialogDescription>
          Paste an npx skills add command, a GitHub repo or link, or a site that publishes skills.
          You read what is there before anything is installed; the command is never run.
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void form.handleSubmit().catch(() => undefined)
        }}
      >
        <form.AppField name="input">
          {(field) => (
            <field.TextField
              label="Skill source"
              placeholder="npx skills add owner/repo --skill code-review"
              autoComplete="off"
              required
              readOnly={busy}
            />
          )}
        </form.AppField>
        <ul className="grid gap-1 text-xs leading-relaxed break-words text-muted-foreground">
          <li>
            <code>npx skills add anthropics/skills --skill pdf</code>
          </li>
          <li>
            <code>https://github.com/owner/repo/tree/main/skills/review</code>
          </li>
          <li>
            <code>developers.cloudflare.com</code> (a site with{" "}
            <code>/.well-known/agent-skills/</code>)
          </li>
        </ul>
        <DialogFooter>
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            Look for skills
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

/** Step 2: every skill found, to read and tick; then install for all bots or none yet. */
function ReviewSkills({
  preview,
  onBack,
  onDone,
}: {
  preview: SkillPreview
  onBack: () => void
  onDone: () => void
}) {
  const { actions } = useHubActions()

  const [picked, setPicked] = useState(
    () =>
      new Set(
        preview.skills.flatMap((skill) => (skill.status === "installed" ? [] : [skill.name])),
      ),
  )

  const [global, setGlobal] = useState(false)

  const install = useActionMutation({
    mutationFn: actions.installSkills,
    onSuccess: onDone,
    loadingMessage: "Installing skills…",
    successMessage: (skills) => `Installed ${skills.map((skill) => skill.name).join(", ")}`,
    errorMessage: "Could not install skills",
  })

  const chosen = preview.skills.filter((skill) => picked.has(skill.name))
  const pinned = preview.version ? ` at ${preview.version.slice(0, 7)}` : ""

  function toggle(name: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current)

      if (on) next.add(name)
      else next.delete(name)

      return next
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {preview.skills.length === 1 ? "1 skill" : `${preview.skills.length} skills`} found
        </DialogTitle>
        <DialogDescription className="break-words">
          {preview.source}
          {pinned}
        </DialogDescription>
      </DialogHeader>
      <p className="flex gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        <ShieldAlert
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        Bots follow the skills you give them, so install only ones you trust. Scripts are kept as
        files: Vex never runs them, but a Codex or Claude Code bot may, after asking under its own
        rules.
      </p>
      <ul className="grid gap-3">
        {preview.skills.map((skill) => (
          <FoundSkillRow
            key={skill.name}
            skill={skill}
            picked={picked.has(skill.name)}
            onPick={(on) => toggle(skill.name, on)}
          />
        ))}
      </ul>
      <Label className="flex items-center gap-2 text-sm font-normal">
        <Switch checked={global} onCheckedChange={setGlobal} />
        Give them to all bots (otherwise, pick bots in each bot's settings)
      </Label>
      <DialogFooter>
        <Button variant="ghost" onClick={onBack} disabled={install.isPending}>
          Back
        </Button>
        <Button
          disabled={chosen.length === 0 || install.isPending}
          onClick={() =>
            install.mutate({
              source: preview.source,
              version: preview.version,
              picks: chosen.map((skill) => ({ name: skill.name, digest: skill.digest })),
              global,
            })
          }
        >
          {install.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          Install {chosen.length === 1 ? "1 skill" : `${chosen.length} skills`}
        </Button>
      </DialogFooter>
    </>
  )
}

/** One found skill: a switch to pick it, its description, and its SKILL.md and files to read. */
function FoundSkillRow({
  skill,
  picked,
  onPick,
}: {
  skill: FoundSkillPreview
  picked: boolean
  onPick: (on: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const status = STATUS[skill.status]

  return (
    <li
      className={cn(
        "grid gap-3 rounded-lg border bg-card p-3",
        picked ? "border-foreground/40" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <Switch aria-label={`Install ${skill.name}`} checked={picked} onCheckedChange={onPick} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <code className="text-sm font-medium break-words">{skill.name}</code>
            <Badge variant={status.tone}>{status.label}</Badge>
          </span>
          <span className="text-xs leading-relaxed break-words text-muted-foreground">
            {skill.description}
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight
            className={cn("motion-safe:transition-transform", open ? "rotate-90" : "")}
            aria-hidden="true"
          />
          Read
        </Button>
      </div>
      {open ? (
        <div className="grid gap-2">
          <div className="max-h-72 overflow-y-auto overscroll-contain rounded-md bg-secondary p-3">
            <Markdown text={skill.body} className="text-sm" />
          </div>
          {skill.files.length > 0 ? (
            <ul className="grid gap-0.5 text-xs text-muted-foreground" aria-label="Other files">
              {skill.files.map((path) => (
                <li key={path} className="flex items-center gap-1.5">
                  <FileText className="size-3" aria-hidden="true" />
                  <code className="min-w-0 break-words">{path}</code>
                </li>
              ))}
            </ul>
          ) : null}
          {skill.skipped.length > 0 ? (
            <p className="text-xs leading-relaxed break-words text-muted-foreground">
              Left out (binary or too large): {skill.skipped.join(", ")}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
