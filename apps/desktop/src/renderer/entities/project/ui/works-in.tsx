import { Link } from "@tanstack/react-router"
import type { Project } from "@vex/core/protocol/projects"
import { cn } from "cn"

import { Folder } from "@/shared/ui/icons"

/** "Works in": the projects whose team includes a bot, each linking to its page. */
export function WorksIn({
  projects,
  className,
}: {
  projects: readonly Project[]
  className?: string
}) {
  if (projects.length === 0) return null

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 text-xs", className)}>
      <span className="text-muted-foreground">Works in</span>
      {projects.map((project) => (
        <Link
          key={project.id}
          to="/projects/$projectId"
          params={{ projectId: project.id }}
          className="inline-flex max-w-48 min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-foreground/90 transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Folder aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
          <span className="truncate">{project.name}</span>
        </Link>
      ))}
    </div>
  )
}
