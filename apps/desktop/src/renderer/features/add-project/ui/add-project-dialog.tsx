import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { folderName } from "@vex/core/projects/project-path"
import type { CreateProjectInput, Project } from "@vex/core/projects/schema"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"
import { type FormEvent, type ReactNode, useState } from "react"

import { BranchChip, runnerTakesProjects } from "@/entities/project"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useDesktopRunner } from "@/shared/hooks/use-desktop-runner"
import { desktopBridge } from "@/shared/lib/desktop"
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
import { ArrowLeft, Folder, FolderInput, Loader2 } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { IconTooltip } from "@/shared/ui/tooltip"

/** The runner the dialog starts on: this computer's, else the first that can take projects. */
function firstRunner(runners: readonly RunnerSummary[], thisComputer: string | null) {
  const here = runners.find((runner) => runner.id === thisComputer)
  const ready = runners.find((runner) => runner.online && runnerTakesProjects(runner))

  return (here ?? ready ?? runners[0])?.id ?? null
}

/** The Computers settings, linked from a sentence rather than described as a path. */
const COMPUTERS_LINK = (
  <Link to="/settings/runners" className={QUIET_LINK}>
    Computers settings
  </Link>
)

/** Why a computer cannot be browsed now, or null when it can. */
function runnerProblem(runner: RunnerSummary | undefined): ReactNode {
  if (!runner) return <>Add a computer in {COMPUTERS_LINK} first.</>

  if (!runner.online) return `${runner.name} is offline. Start it, then try again.`

  if (!runnerTakesProjects(runner)) {
    return (
      <>
        {runner.name} needs an update to work in projects. Update it from {COMPUTERS_LINK}, then try
        again.
      </>
    )
  }

  return null
}

/**
 * Adds a folder on one of the user's runners as a project: browse the runner's folders (from the
 * home folder down), or on this computer pick one in the system's folder dialog.
 */
export function AddProjectDialog({
  open,
  onOpenChange,
  onAdded,
  runnerId: startOn = null,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded?: (project: Project) => void
  /** The computer to start on; else this one, or the first that can take projects. */
  runnerId?: string | null
}) {
  const { userId, actions } = useHubActions()
  const runners = useQuery(hubQueries.runners(userId))
  const desktop = useDesktopRunner()

  const [pickedRunner, setPickedRunner] = useState<string | null>(null)
  const [path, setPath] = useState<string | null>(null)
  const [name, setName] = useState("")

  const list = runners.data ?? []
  const thisComputer = desktop.status?.runnerId ?? null
  const runnerId = pickedRunner ?? startOn ?? firstRunner(list, thisComputer)
  const runner = list.find((candidate) => candidate.id === runnerId)
  const problem = runnerProblem(runner)
  const native = runnerId !== null && runnerId === thisComputer && desktopBridge() !== null

  const listing = useQuery({
    ...hubQueries.runnerDirs(userId, runnerId ?? "", path),
    enabled: open && problem === null && runnerId !== null,
  })

  const folder = listing.data ?? null
  const atHome = folder?.parent === null

  const add = useActionMutation({
    mutationFn: actions.createProject,
    loadingMessage: "Adding the project…",
    successMessage: (project) => `Added ${project.name}`,
    errorMessage: "Could not add the project",
    onSuccess: (project) => {
      close()
      onAdded?.(project)
    },
  })

  function close() {
    setPath(null)
    setName("")
    setPickedRunner(null)
    onOpenChange(false)
  }

  async function chooseNatively() {
    const chosen = await desktopBridge()?.pickFolder()

    if (chosen) setPath(chosen)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!folder || atHome || !runnerId) return

    const input: CreateProjectInput = { runnerId, path: folder.path }
    const trimmed = name.trim()

    if (trimmed) input.name = trimmed

    add.mutate(input)
  }

  function onDialogChange(next: boolean) {
    if (next) onOpenChange(true)
    else close()
  }

  return (
    <Dialog open={open} onOpenChange={onDialogChange}>
      <DialogContent className="sm:max-w-xl">
        <form className="grid gap-4" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>Add a project</DialogTitle>
            <DialogDescription>
              A folder on one of your computers. Codex and Claude Code bots on that computer can
              then work in it.
            </DialogDescription>
          </DialogHeader>

          {list.length > 1 ? (
            <div className="grid gap-1.5">
              <Label htmlFor="project-runner">Computer</Label>
              <Select
                value={runnerId ?? ""}
                items={list.map((item) => ({ value: item.id, label: item.name }))}
                onValueChange={(next) => {
                  setPickedRunner(next)
                  setPath(null)
                }}
              >
                <SelectTrigger id="project-runner" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {list.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.id === thisComputer ? `${item.name} (this computer)` : item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {problem ? <p className="text-sm text-muted-foreground">{problem}</p> : null}

          {problem === null ? (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>Folder</Label>
                {native ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void chooseNatively()}
                  >
                    <FolderInput aria-hidden="true" /> Choose folder…
                  </Button>
                ) : null}
              </div>
              <div className="overflow-hidden rounded-lg border">
                <div className="flex items-center gap-1 border-b bg-muted px-1.5 py-1">
                  <IconTooltip label="Up one folder">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Up one folder"
                      disabled={!folder?.parent}
                      onClick={() => setPath(folder?.parent ?? null)}
                    >
                      <ArrowLeft aria-hidden="true" />
                    </Button>
                  </IconTooltip>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs" title={folder?.path}>
                    {folder?.path ?? "…"}
                  </span>
                  {folder?.branch ? <BranchChip branch={folder.branch} className="pr-1.5" /> : null}
                </div>
                <ul className="max-h-64 overflow-y-auto py-1" aria-label="Folders">
                  {listing.isPending ? (
                    <Delayed>
                      <li className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Loading…
                      </li>
                    </Delayed>
                  ) : null}
                  {listing.error ? (
                    <li className="grid gap-1 px-3 py-2 text-xs" role="alert">
                      <span className="text-destructive">
                        {errorMessage(listing.error, "Could not list this folder.")}
                      </span>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="justify-self-start px-0"
                        onClick={() => setPath(null)}
                      >
                        Back to the home folder
                      </Button>
                    </li>
                  ) : null}
                  {folder?.dirs.length === 0 ? (
                    <li className="px-3 py-2 text-xs text-muted-foreground">No folders inside.</li>
                  ) : null}
                  {folder?.dirs.map((dir) => (
                    <li key={dir.path}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm outline-none hover:bg-hover focus-visible:focus-ring-inset"
                        onClick={() => setPath(dir.path)}
                      >
                        <Folder
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate">{dir.name}</span>
                        {dir.git ? <Badge variant="secondary">git</Badge> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <p className={cn("text-xs text-muted-foreground", atHome ? null : "sr-only")}>
                Open the folder to add, then press Add project.
              </p>
            </div>
          ) : null}

          {problem === null ? (
            <div className="grid gap-1.5">
              <Label htmlFor="project-name">Name</Label>
              <Input
                id="project-name"
                value={name}
                maxLength={60}
                placeholder={
                  folder && !atHome ? folderName(folder.path) : "Defaults to the folder's name"
                }
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!folder || atHome || add.isPending || problem !== null}>
              Add project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
