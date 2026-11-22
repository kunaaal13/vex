import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ChatEnvironment, type Project } from "@vex/core/projects/schema"
import { type FormEvent, useState } from "react"

import { botFitsProject, teamBots } from "@/entities/project"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { BotAvatar } from "@/shared/ui/bot-avatar"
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
 * "New chat in project": pick one of the project's team on its computer (and, for a git project,
 * the folder itself or a new worktree), then open the new chat. The caller owns the trigger and
 * the open state.
 */
export function NewProjectChatDialog({
  project,
  open,
  onOpenChange: setOpen,
  botId: initialBotId,
}: {
  project: Project
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The team member picked first; the first one when left out. */
  botId?: number | undefined
}) {
  const navigate = useNavigate()
  const { userId, actions } = useHubActions()
  const all = useQuery(hubQueries.bots(userId))

  const [picked, setPicked] = useState<number | null>(null)
  const [environment, setEnvironment] = useState<ChatEnvironment>("checkout")

  const bots = teamBots(project, all.data ?? []).filter((bot) => botFitsProject(bot, project))
  const preferred = bots.find((bot) => bot.id === initialBotId)?.id
  const botId = picked ?? preferred ?? bots[0]?.id ?? null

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
      <DialogContent className="max-h-[calc(100dvh-3rem)] overflow-y-auto overscroll-contain sm:max-w-md">
        <form className="grid gap-4" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>New chat in {project.name}</DialogTitle>
            <DialogDescription>Choose a team member and where it works.</DialogDescription>
          </DialogHeader>
          {bots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No bot on this project&apos;s team runs on its computer. Add one with Add bot on the
              project&apos;s page.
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
                      <BotAvatar avatar={bot.avatar} size={20} />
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
                aria-label="Chat workspace"
                className="max-w-full flex-wrap justify-self-start"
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
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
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
