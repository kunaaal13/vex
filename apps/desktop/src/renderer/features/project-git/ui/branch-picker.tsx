import { useQuery } from "@tanstack/react-query"
import type { ChatProject } from "@vex/core/projects/schema"
import { cn } from "cn"
import { useState } from "react"

import { chatBranch } from "@/entities/project"
import { useBotAccount } from "@/shared/api/bot-connection"
import { useChatGit } from "@/shared/api/bot-git"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import { Check, ChevronDown, Folder, GitBranch, Plus } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

/** The look of the row over the composer: quiet text that lights up on hover. */
const PILL = "h-7 max-w-80 min-w-0 gap-1.5 rounded-lg px-2 text-xs font-normal"

/**
 * The project and branch over the composer for a chat already working in a project: where it works and
 * which branch its folder has checked out, live from git. Opening it lists the branches to switch
 * to, and a name that matches none makes it from the current commit. Switching waits for a running
 * reply to finish.
 */
export function BranchPicker({
  botId,
  threadId,
  chat,
  busy,
}: {
  botId: number
  threadId: number
  chat: ChatProject
  busy: boolean
}) {
  const { userId } = useBotAccount()
  const projects = useQuery(hubQueries.projects(userId))
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")

  const project = projects.data?.find((item) => item.id === chat.projectId)
  const repo = chat.environment === "worktree" || Boolean(project?.defaultBranch)
  const git = useChatGit(botId, threadId, repo && open)
  const status = git.status.data?.status ?? null
  const branch = status?.branch ?? chatBranch(chat, project)
  const branches = status?.branches ?? []
  const name = search.trim()
  const fresh = name.length > 0 && !branches.includes(name)

  const change = useActionMutation({
    mutationFn: (target: { branch: string; create: boolean }) =>
      git.run({ kind: "switch", ...target }),
    loadingMessage: "Switching branch…",
    successMessage: (_, target) => (target.create ? "Branch made" : "Switched branch"),
    successDescription: (_, target) => target.branch,
    errorMessage: "Could not switch branch",
    onSuccess: () => {
      setOpen(false)
      setSearch("")
    },
  })

  function pick(target: string, create: boolean) {
    if (target !== branch || create) change.mutate({ branch: target, create })
    else setOpen(false)
  }

  const label = (
    <>
      <Folder aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="max-w-48 truncate max-sm:sr-only">{project?.name ?? "Project"}</span>
      {branch ? (
        <>
          <GitBranch aria-hidden="true" className="ml-1.5 size-3.5 shrink-0 opacity-70" />
          <span className="min-w-0 truncate font-mono text-xs">{branch}</span>
        </>
      ) : null}
    </>
  )

  if (!repo) {
    return (
      <span className={cn(PILL, "inline-flex items-center text-muted-foreground")}>{label}</span>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Works in ${project?.name ?? "the project"} on ${branch ?? "no branch"}; switch branch`}
            title={project?.path}
            className={cn(PILL, "text-muted-foreground hover:text-foreground")}
          />
        }
      >
        {label}
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-72 max-w-[calc(100vw-2rem)] p-0">
        <Command shouldFilter>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder="Switch or make a branch…"
          />
          <CommandList className="overscroll-contain">
            <CommandEmpty>
              {git.status.isPending ? "Loading branches…" : "No branches"}
            </CommandEmpty>
            {branches.length > 0 ? (
              <CommandGroup heading="Branches">
                {branches.map((item) => (
                  <CommandItem
                    key={item}
                    value={item}
                    disabled={busy || change.isPending}
                    onSelect={() => pick(item, false)}
                  >
                    <GitBranch aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{item}</span>
                    {item === branch ? <Check aria-label="Checked out" /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {fresh ? (
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value={`create ${name}`}
                  disabled={busy || change.isPending}
                  onSelect={() => pick(name, true)}
                >
                  <Plus aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    Make branch <span className="font-mono">{name}</span>
                  </span>
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
          {busy ? (
            <p className="border-t px-3 py-2 text-2xs text-muted-foreground">
              Switch once the reply finishes.
            </p>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
