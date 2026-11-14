import type { Project } from "@kriyabot/protocol/projects"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { BranchChip } from "@/entities/project"
import { AddProjectDialog } from "@/features/add-project"
import { ProjectMenu } from "@/features/manage-project"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { Folder, Pin, Plus } from "@/shared/ui/icons"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"

import { SettingsHeader } from "./settings-layout"

/** One project: its name and folder, the computer it is on, and its branch. */
function ProjectRow({ project, runnerName }: { project: Project; runnerName: string }) {
  return (
    <li className="flex items-center justify-between gap-3 p-3">
      <span className="flex min-w-0 items-center gap-3">
        <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="grid min-w-0 gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium">{project.name}</span>
            {project.pinned ? (
              <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />
            ) : null}
            {project.archived ? <Badge variant="secondary">Archived</Badge> : null}
          </span>
          <span className="truncate font-mono text-xs text-muted-foreground" title={project.path}>
            {project.path}
          </span>
          <span className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
            <span className="truncate">{runnerName}</span>
            {project.defaultBranch ? <BranchChip branch={project.defaultBranch} /> : null}
          </span>
        </span>
      </span>
      <ProjectMenu project={project} />
    </li>
  )
}

/** Projects: folders on the user's computers that CLI bots work in, one chat at a time. */
export function ProjectsPage() {
  const { userId } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))
  const runners = useQuery(hubQueries.runners(userId))

  const [adding, setAdding] = useState(false)

  const list = projects.data ?? null
  const active = list?.filter((project) => !project.archived) ?? []
  const archived = list?.filter((project) => project.archived) ?? []
  const runnerNames = new Map((runners.data ?? []).map((runner) => [runner.id, runner.name]))
  const runnerName = (project: Project) => runnerNames.get(project.runnerId) ?? "Removed runner"

  return (
    <>
      <SettingsHeader
        title="Projects"
        description="Folders on your computers that Codex and Claude Code bots can work in, in the folder itself or in a git worktree per chat."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" /> Add project
          </Button>
        }
      />
      <div className="grid gap-6">
        {list === null && !projects.error ? (
          <Delayed>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </Delayed>
        ) : null}
        {list?.length === 0 ? (
          <SettingsEmptyState>
            No projects yet. Add a folder on a computer that runs your bots, then pick it in a new
            chat with a Codex or Claude Code bot.
          </SettingsEmptyState>
        ) : null}
        {active.length > 0 ? (
          <ul className="divide-y rounded-xl border">
            {active.map((project) => (
              <ProjectRow key={project.id} project={project} runnerName={runnerName(project)} />
            ))}
          </ul>
        ) : null}
        {archived.length > 0 ? (
          <section className="grid gap-2" aria-labelledby="archived-projects">
            <h2 id="archived-projects" className="text-xs font-medium text-muted-foreground">
              Archived
            </h2>
            <ul className="divide-y rounded-xl border opacity-80">
              {archived.map((project) => (
                <ProjectRow key={project.id} project={project} runnerName={runnerName(project)} />
              ))}
            </ul>
          </section>
        ) : null}
        {projects.error ? (
          <p className="text-sm text-destructive" role="alert">
            {errorMessage(projects.error, "Could not load projects. Try again.")}
          </p>
        ) : null}
      </div>
      <AddProjectDialog open={adding} onOpenChange={setAdding} />
    </>
  )
}
