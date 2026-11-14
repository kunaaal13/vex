import type { Project, UpdateProjectInput } from "@kriyabot/protocol/projects"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"

import { BranchChip } from "@/entities/project"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import { Archive, Folder, Pin, PinOff, Plus } from "@/shared/ui/icons"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ACTIVE_ROW, RAIL } from "./sidebar-rows"

/** Project rows: a folder tile beside the name and branch. */
const ROW = cn("h-11", RAIL)

/** A project with an update's pin or archive applied, for the optimistic row. */
function withChanges(project: Project, input: UpdateProjectInput): Project {
  return {
    ...project,
    pinned: input.pinned ?? project.pinned,
    archived: input.archived ?? project.archived,
  }
}

/**
 * The sidebar's Projects: the user's live projects, pinned first, each opening its page. Hidden
 * until there is one; Settings → Projects adds them.
 */
export function ProjectNav({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const { actions } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))

  const update = useActionMutation({
    mutationFn: (input: UpdateProjectInput) => actions.updateProject(input),
    errorMessage: "Could not change the project",
    optimistic: {
      queryKey: hubKeys.resource(userId, "projects"),
      update: (list: Project[] | undefined, input: UpdateProjectInput) =>
        list?.map((item) => (item.id === input.projectId ? withChanges(item, input) : item)),
    },
  })

  const live = (projects.data ?? []).filter((project) => !project.archived)

  if (live.length === 0) return null

  return (
    <SidebarGroup>
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
      <IconTooltip label="Add project">
        <SidebarGroupAction render={<Link to="/settings/projects" aria-label="Add project" />}>
          <Plus aria-hidden="true" />
        </SidebarGroupAction>
      </IconTooltip>
      <SidebarMenu>
        {live.map((project) => (
          <SidebarMenuItem key={project.id}>
            <ContextMenu>
              <ContextMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    tooltip={project.name}
                    className={ROW}
                    render={
                      <Link
                        to="/projects/$projectId"
                        params={{ projectId: project.id }}
                        activeProps={ACTIVE_ROW}
                      />
                    }
                  />
                }
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-secondary text-muted-foreground group-data-[collapsible=icon]:size-7">
                  <Folder aria-hidden="true" className="size-4" />
                </span>
                <span className="grid min-w-0">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-md text-foreground/95">{project.name}</span>
                    {project.pinned ? (
                      <Pin aria-label="Pinned" className="size-3 shrink-0 text-muted-foreground" />
                    ) : null}
                  </span>
                  {project.defaultBranch ? (
                    <BranchChip branch={project.defaultBranch} />
                  ) : (
                    <span className="truncate text-2xs text-muted-foreground">Folder</span>
                  )}
                </span>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-44">
                <ContextMenuItem
                  onSelect={() =>
                    void navigate({
                      to: "/projects/$projectId",
                      params: { projectId: project.id },
                    })
                  }
                >
                  <Folder aria-hidden="true" />
                  Open project
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => update.mutate({ projectId: project.id, pinned: !project.pinned })}
                >
                  {project.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
                  {project.pinned ? "Unpin" : "Pin"}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onSelect={() => update.mutate({ projectId: project.id, archived: true })}
                >
                  <Archive aria-hidden="true" />
                  Archive
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}
