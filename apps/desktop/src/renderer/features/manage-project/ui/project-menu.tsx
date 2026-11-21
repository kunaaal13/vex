import type { Project, UpdateProjectInput } from "@vex/core/projects/schema"

import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import {
  Archive,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

/** A project with an update's fields applied; fields the update leaves out stay as they are. */
function withChanges(project: Project, input: UpdateProjectInput): Project {
  return {
    ...project,
    name: input.name ?? project.name,
    pinned: input.pinned ?? project.pinned,
    archived: input.archived ?? project.archived,
  }
}

/** What a project's menu can do; every menu that shows a project spends the same four. */
export interface ProjectActions {
  rename: () => void
  togglePin: () => void
  toggleArchive: () => void
  /** Asks first: Vex forgets the project, the folder stays on disk. */
  remove: () => void
}

/** A project's rename, pin, archive and remove, with their toasts and the optimistic list. */
export function useProjectActions(
  project: Project,
  /** After a remove: a page about the project navigates away. */
  onRemoved?: () => void,
): ProjectActions {
  const alert = useAlert()
  const { userId, actions } = useHubActions()

  const update = useActionMutation({
    mutationFn: (input: UpdateProjectInput) => actions.updateProject(input),
    errorMessage: "Could not change the project",
    optimistic: {
      queryKey: hubKeys.resource(userId, "projects"),
      update: (list: Project[] | undefined, input: UpdateProjectInput) =>
        list?.map((item) => (item.id === input.projectId ? withChanges(item, input) : item)),
    },
  })

  const removal = useActionMutation({
    mutationFn: (projectId: number) => actions.deleteProject(projectId),
    successMessage: `Removed ${project.name}`,
    errorMessage: "Could not remove the project",
    onSuccess: () => onRemoved?.(),
  })

  async function rename() {
    const name = await alert.prompt({
      title: "Rename project",
      label: "Name",
      defaultValue: project.name,
      confirmLabel: "Rename",
    })

    if (name?.trim()) update.mutate({ projectId: project.id, name: name.trim() })
  }

  async function remove() {
    const confirmed = await alert.confirm({
      title: `Remove ${project.name} from Vex?`,
      description:
        "Vex forgets the project; the folder and its files stay on your computer. Its chats keep their history but can no longer send.",
      destructive: true,
      confirmLabel: "Remove project",
    })

    if (!confirmed) return

    removal.mutate(project.id)
  }

  return {
    rename: () => void rename(),
    togglePin: () => update.mutate({ projectId: project.id, pinned: !project.pinned }),
    toggleArchive: () => update.mutate({ projectId: project.id, archived: !project.archived }),
    remove: () => void remove(),
  }
}

/**
 * A project's menu items, the same in its ⋯ menu and the sidebar's right-click menu: a new chat
 * when the caller can start one, rename, pin, archive or unarchive, then remove.
 */
export function ProjectMenuItems({
  project,
  actions,
  onNewChat,
}: {
  project: Project
  actions: ProjectActions
  /** Opens the new-chat dialog; the item is left out without it. */
  onNewChat?: (() => void) | undefined
}) {
  return (
    <>
      {onNewChat && !project.archived ? (
        <>
          <DropdownMenuItem onSelect={onNewChat}>
            <MessageSquarePlus aria-hidden="true" />
            New chat…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuItem onSelect={actions.rename}>
        <Pencil aria-hidden="true" />
        Rename…
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={actions.togglePin}>
        {project.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
        {project.pinned ? "Unpin" : "Pin"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={actions.toggleArchive}>
        <Archive aria-hidden="true" />
        {project.archived ? "Unarchive" : "Archive"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={actions.remove}>
        <Trash2 aria-hidden="true" />
        Remove from Vex…
      </DropdownMenuItem>
    </>
  )
}

/** A project's ⋯ menu: `ProjectMenuItems` behind an icon button. */
export function ProjectMenu({
  project,
  onDeleted,
  onNewChat,
}: {
  project: Project
  /** After a remove: a page about the project navigates away. */
  onDeleted?: () => void
  /** Opens the new-chat dialog, so the menu offers New chat as the sidebar does. */
  onNewChat?: () => void
}) {
  const actions = useProjectActions(project, onDeleted)
  const label = `More for ${project.name}`

  return (
    <DropdownMenu>
      <IconTooltip label={label}>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" className="rounded-md" aria-label={label} />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="end" className="w-48">
        <ProjectMenuItems project={project} actions={actions} onNewChat={onNewChat} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
