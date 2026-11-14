import type { Project, UpdateProjectInput } from "@kriyabot/protocol/projects"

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
import { Archive, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "@/shared/ui/icons"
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

/** A project row's menu: rename, pin, archive, and delete after a confirm. */
export function ProjectMenu({
  project,
  onDeleted,
}: {
  project: Project
  /** After a delete: a page about the project navigates away. */
  onDeleted?: () => void
}) {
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

  const deletion = useActionMutation({
    mutationFn: (projectId: number) => actions.deleteProject(projectId),
    successMessage: `Deleted ${project.name}`,
    errorMessage: "Could not delete the project",
    onSuccess: () => onDeleted?.(),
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
      title: `Delete ${project.name}?`,
      description:
        "Kriya forgets the project; the folder and its files stay on your computer. Its chats keep their history but can no longer send.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!confirmed) return

    deletion.mutate(project.id)
  }

  return (
    <DropdownMenu>
      <IconTooltip label="Project actions">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={`${project.name} actions`}
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={() => void rename()}>
          <Pencil aria-hidden="true" />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => update.mutate({ projectId: project.id, pinned: !project.pinned })}
        >
          {project.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
          {project.pinned ? "Unpin" : "Pin"}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => update.mutate({ projectId: project.id, archived: !project.archived })}
        >
          <Archive aria-hidden="true" />
          {project.archived ? "Unarchive" : "Archive"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
          <Trash2 aria-hidden="true" />
          Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
