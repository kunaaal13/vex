import type { ChatProject } from "@kriyabot/protocol/projects"
import { useQuery } from "@tanstack/react-query"

import { BranchChip, chatBranch } from "@/entities/project"
import { useBotAccount } from "@/shared/api/bot-connection"
import { hubQueries } from "@/shared/api/hub-queries"
import { Folder } from "@/shared/ui/icons"

/** The chat header's note of where a project chat works: the project and its branch. */
export function ChatProjectBadge({ chat }: { chat: ChatProject }) {
  const { userId } = useBotAccount()
  const projects = useQuery(hubQueries.projects(userId))

  const project = projects.data?.find((item) => item.id === chat.projectId)
  const branch = chatBranch(chat, project)
  const name = project?.name ?? (projects.data ? "Deleted project" : "Project")

  return (
    <span
      className="flex min-w-0 shrink items-center gap-2 rounded-md px-1.5 py-1 text-xs text-muted-foreground"
      title={project?.path}
    >
      <Folder aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
      {branch ? <BranchChip branch={branch} className="max-sm:hidden" /> : null}
    </span>
  )
}
