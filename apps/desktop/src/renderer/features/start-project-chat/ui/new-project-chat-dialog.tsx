import { ChatEnvironment, type Project } from "@kriyabot/protocol/projects"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"

import { botFitsProject } from "@/entities/project"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Label } from "@/shared/ui/label"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

/**
 * "New chat in project": pick one of the CLI bots on the project's computer that may work there
 * (and, for a git project, the folder itself or a new worktree), then open the new chat. The
 * caller owns the trigger and the open state.
 */
export function NewProjectChatDialog({
  project,
  open,
  onOpenChange: setOpen,
}: {
  project: Project
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const { userId, actions } = useHubActions()
  const all = useQuery(hubQueries.bots(userId))

  const [picked, setPicked] = useState<number | null>(null)
  const [environment, setEnvironment] = useState<ChatEnvironment>("checkout")

  const bots = (all.data ?? []).filter((bot) => bot.kind === "bot" && botFitsProject(bot, project))
  const botId = picked ?? bots[0]?.id ?? null

  const start = useActionMutation({
    mutationFn: actions.startProjectChat,
    errorMessage: "Could not start the chat",
    onSuccess: async (chat) => {
      setOpen(false)
      await navigate({
        to: "/bots/$botId",
        params: { botId: chat.botId },
        search: { thread: chat.threadId },
      })
    },
  })

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (botId === null) return

    start.mutate({ projectId: project.id, botId, environment })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <form className="grid gap-4" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>New chat in {project.name}</DialogTitle>
            <DialogDescription>
              A Codex or Claude Code bot on this project&apos;s computer works in it.
            </DialogDescription>
          </DialogHeader>
          {bots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Codex or Claude Code bot runs on this computer yet. In a bot&apos;s settings, set
              Runs on to this computer, then come back.
            </p>
          ) : (
            <div className="grid gap-1.5">
              <Label htmlFor="project-chat-bot">Bot</Label>
              <Select
                value={botId === null ? "" : String(botId)}
                items={bots.map((bot) => ({ value: String(bot.id), label: bot.name }))}
                onValueChange={(next) => setPicked(Number(next))}
              >
                <SelectTrigger id="project-chat-bot" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {bots.map((bot) => (
                    <SelectItem key={bot.id} value={String(bot.id)}>
                      {bot.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {project.defaultBranch && bots.length > 0 ? (
            <div className="grid gap-1.5">
              <Label>Works in</Label>
              <SegmentedControl
                value={environment}
                onValueChange={(next) => {
                  const parsed = ChatEnvironment.safeParse(next)

                  if (parsed.success) setEnvironment(parsed.data)
                }}
                className="justify-self-start"
              >
                <SegmentedControlItem value="checkout">The folder</SegmentedControlItem>
                <SegmentedControlItem value="worktree">New worktree</SegmentedControlItem>
              </SegmentedControl>
              <p className="text-xs text-muted-foreground">
                {environment === "worktree"
                  ? "Its own folder and branch, made before the first reply."
                  : `Works on what is checked out there now (${project.defaultBranch} when added).`}
              </p>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={botId === null || start.isPending}>
              Start chat
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
